"""Premium upgrades: Razorpay subscriptions, webhooks, and upgrade requests to the owner."""

import json
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import structlog
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import null, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_admin
from app.billing import razorpay
from app.core.config import settings
from app.db.session import get_db_session
from app.organizations.models import BillingEvent, Organization, Plan, PlatformAuditEvent
from app.organizations.platform_routes import PLAN_CHANGED
from app.organizations.routes import plan_out
from app.organizations.service import audit
from app.scheduling.models import OutboxEvent
from app.tenancy import bypass_scope
from app.users.models import User

router = APIRouter(prefix="/api/v1", tags=["Billing"])
logger = structlog.get_logger(__name__)

UPGRADE_REQUESTED = "platform.upgrade_requested"
# Razorpay subscription states that mean the organisation has paid for the current period.
PAID_STATES = {"authenticated", "active"}
ENDED_STATES = {"halted", "cancelled", "completed", "expired"}


class SubscribeIn(BaseModel):
    plan_code: str = Field(min_length=1, max_length=30)


class VerifyIn(BaseModel):
    razorpay_payment_id: str = Field(min_length=5, max_length=64)
    razorpay_subscription_id: str = Field(min_length=5, max_length=64)
    razorpay_signature: str = Field(min_length=10, max_length=256)


class UpgradeRequestIn(BaseModel):
    plan_code: str = Field(min_length=1, max_length=30)
    note: str | None = Field(default=None, max_length=1000)


async def _organization(db: AsyncSession, user: User) -> Organization:
    organization = await db.scalar(
        select(Organization)
        .where(Organization.id == user.organization_id)
        .with_for_update(of=Organization)
    )
    if organization is None:
        raise HTTPException(404, "Organisation not found")
    return organization


def _notify(db: AsyncSession, organization: Organization, plan_name: str) -> None:
    db.add(
        OutboxEvent(
            event_type=PLAN_CHANGED,
            aggregate_id=organization.id,
            payload={"organization_id": str(organization.id), "plan": plan_name},
            processing_status="pending",
            attempt_count=0,
            organization_id=organization.id,
        )
    )


@router.get("/organization/billing")
async def billing_overview(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict:
    organization = await db.get(Organization, user.organization_id)
    assert organization is not None
    plans = (
        await db.scalars(select(Plan).where(Plan.is_public.is_(True)).order_by(Plan.price_minor))
    ).all()
    return {
        "online_payment": razorpay.razorpay_enabled(),
        "plan": plan_out(organization.plan),
        "plans": [plan_out(plan) for plan in plans],
        "subscription_status": organization.subscription_status,
        "current_period_end": organization.current_period_end,
    }


@router.post("/organization/billing/subscribe")
async def subscribe(
    data: SubscribeIn,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """Start a Razorpay subscription; the browser completes it in Razorpay Checkout."""
    organization = await _organization(db, user)
    plan = await db.scalar(
        select(Plan).where(Plan.code == data.plan_code, Plan.is_public.is_(True))
    )
    if plan is None or plan.price_minor == 0:
        raise HTTPException(404, "Choose a paid plan")
    if not plan.razorpay_plan_id:
        raise HTTPException(
            409, "This plan can't be paid online yet. Send an upgrade request instead."
        )
    if organization.subscription_status in PAID_STATES and organization.plan_id == plan.id:
        raise HTTPException(409, "You're already on this plan")
    subscription = await razorpay.create_subscription(
        razorpay_plan_id=plan.razorpay_plan_id,
        organization_id=str(organization.id),
        plan_code=plan.code,
    )
    organization.razorpay_subscription_id = subscription["id"]
    organization.subscription_status = subscription.get("status", "created")
    audit(
        db,
        "billing.subscription_created",
        actor=user,
        organization_id=organization.id,
        plan=plan.code,
    )
    await db.commit()
    return {
        "key_id": settings.RAZORPAY_KEY_ID,
        "subscription_id": subscription["id"],
        "organization_name": organization.name,
        "plan_name": plan.name,
        "prefill": {"name": user.full_name, "email": user.email},
    }


@router.post("/organization/billing/verify")
async def verify_payment(
    data: VerifyIn, user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict:
    """Checkout finished: check Razorpay's signature, then switch to the paid plan."""
    organization = await _organization(db, user)
    if data.razorpay_subscription_id != organization.razorpay_subscription_id:
        raise HTTPException(409, "This payment is for a different subscription")
    if not razorpay.payment_signature_valid(
        data.razorpay_payment_id, data.razorpay_subscription_id, data.razorpay_signature
    ):
        logger.warning("razorpay_signature_invalid", organization_id=str(organization.id))
        raise HTTPException(400, "We couldn't verify this payment. You haven't been charged twice.")
    plan = await _plan_for_subscription(db, organization)
    organization.subscription_status = "authenticated"
    if plan is not None:
        organization.plan_id = plan.id
        _notify(db, organization, plan.name)
    audit(
        db,
        "billing.payment_verified",
        actor=user,
        organization_id=organization.id,
        payment_id=data.razorpay_payment_id,
    )
    await db.commit()
    return {"status": "authenticated", "plan": plan.name if plan else None}


async def _plan_for_subscription(db: AsyncSession, organization: Organization) -> Plan | None:
    """The plan chosen when this subscription was created (recorded in the audit log)."""
    created = await db.scalar(
        select(PlatformAuditEvent)
        .where(
            PlatformAuditEvent.organization_id == organization.id,
            PlatformAuditEvent.action == "billing.subscription_created",
        )
        .order_by(PlatformAuditEvent.created_at.desc())
        .limit(1)
    )
    code = (created.detail or {}).get("plan") if created else None
    return await db.scalar(select(Plan).where(Plan.code == code)) if code else None


@router.post("/organization/billing/cancel")
async def cancel(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict:
    """Stop renewing; the paid plan lasts until the end of the period already paid for."""
    organization = await _organization(db, user)
    if (
        not organization.razorpay_subscription_id
        or organization.subscription_status not in PAID_STATES
    ):
        raise HTTPException(409, "There's no active subscription to cancel")
    await razorpay.cancel_subscription(organization.razorpay_subscription_id)
    organization.subscription_status = "cancelling"
    audit(db, "billing.cancel_requested", actor=user, organization_id=organization.id)
    await db.commit()
    return {"status": "cancelling", "current_period_end": organization.current_period_end}


@router.post("/organization/billing/upgrade-request", status_code=202)
async def request_upgrade(
    data: UpgradeRequestIn,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """Ask the platform owner to move the organisation to another plan (no online payment)."""
    plan = await db.scalar(
        select(Plan).where(Plan.code == data.plan_code, Plan.is_public.is_(True))
    )
    if plan is None:
        raise HTTPException(404, "Plan not found")
    audit(
        db,
        "billing.upgrade_requested",
        actor=user,
        organization_id=user.organization_id,
        plan=plan.code,
        note=data.note,
    )
    db.add(
        OutboxEvent(
            event_type=UPGRADE_REQUESTED,
            aggregate_id=user.organization_id,
            payload={
                "organization_id": str(user.organization_id),
                "plan": plan.name,
                "note": data.note,
            },
            processing_status="pending",
            attempt_count=0,
            # Addressed to the platform owner: explicitly no organisation (not the default).
            organization_id=null(),
        )
    )
    await db.commit()
    return {"message": f"Request sent. The {settings.PRODUCT_NAME} team will contact you."}


@router.post("/billing/razorpay/webhook", include_in_schema=False)
async def razorpay_webhook(
    request: Request,
    signature: str = Header(alias="X-Razorpay-Signature", min_length=10, max_length=256),
    event_id: str | None = Header(default=None, alias="X-Razorpay-Event-Id", max_length=100),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    body = await request.body()
    if not razorpay.webhook_signature_valid(body, signature):
        raise HTTPException(400, "Invalid signature")
    event = json.loads(body)
    event_type = str(event.get("event", ""))
    entity = (event.get("payload", {}).get("subscription") or {}).get("entity") or {}
    await bypass_scope(db)
    organization = None
    notes = entity.get("notes") or {}
    if notes.get("organization_id"):
        try:
            organization = await db.get(Organization, UUID(str(notes["organization_id"])))
        except ValueError:
            organization = None
    if organization is None and entity.get("id"):
        organization = await db.scalar(
            select(Organization).where(Organization.razorpay_subscription_id == entity["id"])
        )
    db.add(
        BillingEvent(
            event_id=event_id or f"{event_type}:{entity.get('id')}:{event.get('created_at')}",
            event_type=event_type,
            organization_id=organization.id if organization else None,
            payload=event,
        )
    )
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        return {"status": "duplicate"}  # already processed; Razorpay retries are harmless
    if organization is not None and event_type.startswith("subscription."):
        await _apply_subscription_event(db, organization, event_type, entity, notes)
    await db.commit()
    return {"status": "ok"}


async def _apply_subscription_event(
    db: AsyncSession,
    organization: Organization,
    event_type: str,
    entity: dict[str, Any],
    notes: dict[str, Any],
) -> None:
    state = str(entity.get("status") or event_type.split(".", 1)[1])
    organization.subscription_status = state
    if entity.get("id"):
        organization.razorpay_subscription_id = entity["id"]
    if entity.get("current_end"):
        organization.current_period_end = datetime.fromtimestamp(int(entity["current_end"]), UTC)
    if state in PAID_STATES or event_type in ("subscription.charged", "subscription.resumed"):
        plan = (
            await db.scalar(select(Plan).where(Plan.code == notes.get("plan_code")))
            if notes.get("plan_code")
            else await db.scalar(select(Plan).where(Plan.razorpay_plan_id == entity.get("plan_id")))
        )
        if plan is not None and organization.plan_id != plan.id:
            organization.plan_id = plan.id
            _notify(db, organization, plan.name)
    elif state in ENDED_STATES:
        free = await db.scalar(select(Plan).where(Plan.code == "free"))
        if free is not None and organization.plan_id != free.id:
            organization.plan_id = free.id
            _notify(db, organization, free.name)
    audit(db, f"billing.{event_type}", actor=None, organization_id=organization.id, status=state)
