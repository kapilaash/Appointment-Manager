"""The platform owner's console: organisations, seat requests, plans and the audit log.

Every action here is recorded in platform_audit_events. The owner sees organisation details,
their admins and counts, never another organisation's clients or bookings.
"""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_platform_owner
from app.auth.session_store import SessionStore
from app.db.session import get_db_session
from app.organizations.models import (
    Membership,
    Organization,
    OrganizationStatus,
    Plan,
    PlatformAuditEvent,
    SeatRequest,
)
from app.organizations.routes import organization_out, plan_out, seat_request_out
from app.organizations.service import audit
from app.scheduling.models import Appointment, OutboxEvent
from app.users.models import User

router = APIRouter(prefix="/api/v1/platform", tags=["Platform owner"])
Owner = Depends(require_platform_owner)
Db = Depends(get_db_session)

# Events delivered to the organisation's admins (bell, push and email).
ORGANIZATION_EVENT_PREFIX = "organization."
APPROVED = "organization.approved"
DECLINED = "organization.declined"
SUSPENDED = "organization.suspended"
REACTIVATED = "organization.reactivated"
SEATS_DECIDED = "organization.seat_request_decided"
PLAN_CHANGED = "organization.plan_changed"


class NoteIn(BaseModel):
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note")
    @classmethod
    def clean(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None


class RequiredNoteIn(BaseModel):
    note: str = Field(min_length=3, max_length=1000)


class PlanChangeIn(BaseModel):
    plan_code: str = Field(min_length=1, max_length=30)
    extra_admins: int | None = Field(default=None, ge=0, le=100)
    extra_coaches: int | None = Field(default=None, ge=0, le=1000)
    note: str | None = Field(default=None, max_length=1000)


class DeleteIn(BaseModel):
    confirm_slug: str = Field(min_length=3, max_length=40)


class PlanIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price_minor: int = Field(ge=0, le=100_000_000)
    max_admins: int = Field(ge=1, le=1000)
    max_coaches: int = Field(ge=0, le=10_000)
    is_public: bool = True
    razorpay_plan_id: str | None = Field(default=None, max_length=64)


def _notify_organization(
    db: AsyncSession, event_type: str, organization: Organization, **extra: Any
) -> None:
    db.add(
        OutboxEvent(
            event_type=event_type,
            aggregate_id=organization.id,
            payload={"organization_id": str(organization.id), **extra},
            processing_status="pending",
            attempt_count=0,
            organization_id=organization.id,
        )
    )


async def _admins(db: AsyncSession, organization_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.organization_id == organization_id, Membership.role == "admin")
            .order_by(User.full_name)
        )
    ).all()
    return [
        {
            "id": str(user.id),
            "full_name": user.full_name,
            "email": user.email,
            "active": membership.is_active and user.is_active,
            "mfa_enabled": user.mfa_enabled,
        }
        for user, membership in rows
    ]


async def _counts(db: AsyncSession, organization_ids: list[UUID]) -> dict[UUID, dict[str, int]]:
    counts: dict[UUID, dict[str, int]] = {
        oid: {"admins": 0, "coaches": 0, "bookings": 0} for oid in organization_ids
    }
    if not organization_ids:
        return counts
    for oid, role, total in (
        await db.execute(
            select(Membership.organization_id, Membership.role, func.count())
            .where(Membership.organization_id.in_(organization_ids), Membership.is_active.is_(True))
            .group_by(Membership.organization_id, Membership.role)
        )
    ).all():
        counts[oid]["admins" if role == "admin" else "coaches"] = total
    for oid, total in (
        await db.execute(
            select(Appointment.organization_id, func.count())
            .where(Appointment.organization_id.in_(organization_ids))
            .group_by(Appointment.organization_id)
        )
    ).all():
        counts[oid]["bookings"] = total
    return counts


async def _org(db: AsyncSession, organization_id: UUID) -> Organization:
    organization = await db.scalar(
        select(Organization)
        .where(Organization.id == organization_id)
        .with_for_update(of=Organization)
    )
    if organization is None:
        raise HTTPException(404, "Organisation not found")
    return organization


async def _org_detail(db: AsyncSession, organization: Organization) -> dict[str, Any]:
    detail = await organization_out(db, organization)
    detail["admins"] = await _admins(db, organization.id)
    detail["counts"] = (await _counts(db, [organization.id]))[organization.id]
    detail["review_note"] = organization.review_note
    detail["reviewed_at"] = organization.reviewed_at
    return detail


@router.get("/overview")
async def overview(_: User = Owner, db: AsyncSession = Db) -> dict:
    by_status = dict(
        (
            await db.execute(
                select(Organization.status, func.count()).group_by(Organization.status)
            )
        ).all()
    )
    premium = await db.scalar(
        select(func.count())
        .select_from(Organization)
        .join(Plan, Plan.id == Organization.plan_id)
        .where(Plan.code != "free", Organization.status == "active")
    )
    return {
        "organizations": {
            status.value: by_status.get(status.value, 0) for status in OrganizationStatus
        },
        "pending_seat_requests": await db.scalar(
            select(func.count()).select_from(SeatRequest).where(SeatRequest.status == "pending")
        ),
        "premium_organizations": premium or 0,
        "people": await db.scalar(select(func.count()).select_from(User)),
        "bookings": await db.scalar(select(func.count()).select_from(Appointment)),
    }


@router.get("/organizations")
async def organizations(
    status: str | None = Query(default=None, max_length=16),
    q: str | None = Query(default=None, max_length=120),
    _: User = Owner,
    db: AsyncSession = Db,
) -> list[dict]:
    query = select(Organization).order_by(Organization.created_at.desc()).limit(200)
    if status:
        query = query.where(Organization.status == status)
    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            func.lower(Organization.name).like(pattern) | Organization.slug.like(pattern)
        )
    rows = (await db.scalars(query)).all()
    counts = await _counts(db, [row.id for row in rows])
    admins = {row.id: await _admins(db, row.id) for row in rows}
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "slug": row.slug,
            "status": row.status,
            "country_code": row.country_code,
            "plan": row.plan.name,
            "plan_code": row.plan.code,
            "created_at": row.created_at,
            "counts": counts[row.id],
            "admins": admins[row.id],
        }
        for row in rows
    ]


@router.get("/organizations/{organization_id}")
async def organization_detail(
    organization_id: UUID, _: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await db.get(Organization, organization_id)
    if organization is None:
        raise HTTPException(404, "Organisation not found")
    return await _org_detail(db, organization)


async def _set_status(
    db: AsyncSession,
    owner: User,
    organization: Organization,
    status: OrganizationStatus,
    note: str | None,
    action: str,
    event: str,
) -> dict:
    organization.status = status.value
    organization.reviewed_by = owner.id
    organization.reviewed_at = datetime.now(UTC)
    organization.review_note = note
    audit(db, action, actor=owner, organization_id=organization.id, note=note)
    _notify_organization(db, event, organization, note=note)
    await db.commit()
    return await _org_detail(db, organization)


@router.post("/organizations/{organization_id}/approve")
async def approve(
    organization_id: UUID, data: NoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await _org(db, organization_id)
    if organization.status != OrganizationStatus.PENDING.value:
        raise HTTPException(
            409, f"This organisation is {organization.status}, not waiting for approval"
        )
    return await _set_status(
        db,
        owner,
        organization,
        OrganizationStatus.ACTIVE,
        data.note,
        "organization.approved",
        APPROVED,
    )


@router.post("/organizations/{organization_id}/decline")
async def decline(
    organization_id: UUID, data: RequiredNoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await _org(db, organization_id)
    if organization.status != OrganizationStatus.PENDING.value:
        raise HTTPException(
            409, f"This organisation is {organization.status}, not waiting for approval"
        )
    return await _set_status(
        db,
        owner,
        organization,
        OrganizationStatus.DECLINED,
        data.note,
        "organization.declined",
        DECLINED,
    )


@router.post("/organizations/{organization_id}/suspend")
async def suspend(
    organization_id: UUID, data: RequiredNoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await _org(db, organization_id)
    if organization.status != OrganizationStatus.ACTIVE.value:
        raise HTTPException(409, "Only active organisations can be suspended")
    result = await _set_status(
        db,
        owner,
        organization,
        OrganizationStatus.SUSPENDED,
        data.note,
        "organization.suspended",
        SUSPENDED,
    )
    # Members of a suspended organisation are signed out of it now, not at their next request.
    for member_id in (
        await db.scalars(
            select(Membership.user_id).where(Membership.organization_id == organization.id)
        )
    ).all():
        await SessionStore.destroy_user_sessions(member_id)
    return result


@router.post("/organizations/{organization_id}/reactivate")
async def reactivate(
    organization_id: UUID, data: NoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await _org(db, organization_id)
    if organization.status not in (
        OrganizationStatus.SUSPENDED.value,
        OrganizationStatus.DECLINED.value,
    ):
        raise HTTPException(409, "Only suspended or declined organisations can be reactivated")
    return await _set_status(
        db,
        owner,
        organization,
        OrganizationStatus.ACTIVE,
        data.note,
        "organization.reactivated",
        REACTIVATED,
    )


@router.post("/organizations/{organization_id}/plan")
async def change_plan(
    organization_id: UUID, data: PlanChangeIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    """Move an organisation to a plan (e.g. a complimentary Premium) and set extra seats."""
    organization = await _org(db, organization_id)
    plan = await db.scalar(select(Plan).where(Plan.code == data.plan_code))
    if plan is None:
        raise HTTPException(404, "Plan not found")
    before = {
        "plan": organization.plan.code,
        "extra_admins": organization.extra_admins,
        "extra_coaches": organization.extra_coaches,
    }
    organization.plan_id = plan.id
    if data.extra_admins is not None:
        organization.extra_admins = data.extra_admins
    if data.extra_coaches is not None:
        organization.extra_coaches = data.extra_coaches
    audit(
        db,
        "organization.plan_changed",
        actor=owner,
        organization_id=organization.id,
        before=before,
        plan=plan.code,
        extra_admins=organization.extra_admins,
        extra_coaches=organization.extra_coaches,
        note=data.note,
    )
    _notify_organization(db, PLAN_CHANGED, organization, plan=plan.name)
    await db.commit()
    await db.refresh(organization, attribute_names=["plan"])
    return await _org_detail(db, organization)


@router.delete("/organizations/{organization_id}", status_code=204)
async def delete_organization(
    organization_id: UUID, data: DeleteIn, owner: User = Owner, db: AsyncSession = Db
) -> None:
    """Permanently delete a suspended or declined organisation and all of its data."""
    organization = await _org(db, organization_id)
    if organization.status not in (
        OrganizationStatus.SUSPENDED.value,
        OrganizationStatus.DECLINED.value,
    ):
        raise HTTPException(409, "Suspend the organisation first; only then can it be deleted.")
    if data.confirm_slug.strip().lower() != organization.slug:
        raise HTTPException(422, "Type the organisation's web name exactly to confirm.")
    audit(
        db,
        "organization.deleted",
        actor=owner,
        organization_id=None,
        name=organization.name,
        slug=organization.slug,
        id=organization.id,
    )
    member_ids = (
        await db.scalars(
            select(Membership.user_id).where(Membership.organization_id == organization.id)
        )
    ).all()
    await db.delete(organization)
    await db.flush()
    # People who belonged nowhere else lose their now-empty accounts.
    for member_id in member_ids:
        if await db.scalar(select(Membership.id).where(Membership.user_id == member_id)) is None:
            person = await db.get(User, member_id)
            if person is not None and not person.is_platform_owner:
                await db.delete(person)
    await db.commit()
    for member_id in member_ids:
        await SessionStore.destroy_user_sessions(member_id)


@router.get("/seat-requests")
async def list_seat_requests(
    status: str | None = Query(default="pending", max_length=12),
    _: User = Owner,
    db: AsyncSession = Db,
) -> list[dict]:
    query = select(SeatRequest).order_by(SeatRequest.created_at.desc()).limit(200)
    if status:
        query = query.where(SeatRequest.status == status)
    rows = (await db.scalars(query)).all()
    return [
        {
            **seat_request_out(item),
            "organization": {
                "id": str(item.organization.id),
                "name": item.organization.name,
                "slug": item.organization.slug,
                "plan": item.organization.plan.name,
                "extra_admins": item.organization.extra_admins,
                "extra_coaches": item.organization.extra_coaches,
            },
        }
        for item in rows
    ]


async def _seat_request(db: AsyncSession, request_id: UUID) -> SeatRequest:
    item = await db.scalar(
        select(SeatRequest).where(SeatRequest.id == request_id).with_for_update(of=SeatRequest)
    )
    if item is None:
        raise HTTPException(404, "Seat request not found")
    if item.status != "pending":
        raise HTTPException(409, f"This request is already {item.status}")
    return item


@router.post("/seat-requests/{request_id}/approve")
async def approve_seats(
    request_id: UUID, data: NoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    item = await _seat_request(db, request_id)
    organization = await _org(db, item.organization_id)
    organization.extra_admins += item.extra_admins
    organization.extra_coaches += item.extra_coaches
    item.status = "approved"
    item.reviewed_by, item.reviewed_at, item.review_note = owner.id, datetime.now(UTC), data.note
    audit(
        db,
        "seat_request.approved",
        actor=owner,
        organization_id=organization.id,
        extra_admins=item.extra_admins,
        extra_coaches=item.extra_coaches,
    )
    _notify_organization(db, SEATS_DECIDED, organization, outcome="approved", note=data.note)
    await db.commit()
    return seat_request_out(item)


@router.post("/seat-requests/{request_id}/decline")
async def decline_seats(
    request_id: UUID, data: RequiredNoteIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    item = await _seat_request(db, request_id)
    organization = await _org(db, item.organization_id)
    item.status = "declined"
    item.reviewed_by, item.reviewed_at, item.review_note = owner.id, datetime.now(UTC), data.note
    audit(db, "seat_request.declined", actor=owner, organization_id=organization.id, note=data.note)
    _notify_organization(db, SEATS_DECIDED, organization, outcome="declined", note=data.note)
    await db.commit()
    return seat_request_out(item)


@router.get("/plans")
async def plans(_: User = Owner, db: AsyncSession = Db) -> list[dict]:
    rows = await db.scalars(select(Plan).order_by(Plan.price_minor))
    return [{**plan_out(plan), "razorpay_plan_id": plan.razorpay_plan_id} for plan in rows]


@router.put("/plans/{plan_id}")
async def update_plan(
    plan_id: UUID, data: PlanIn, owner: User = Owner, db: AsyncSession = Db
) -> dict:
    plan = await db.get(Plan, plan_id)
    if plan is None:
        raise HTTPException(404, "Plan not found")
    if plan.code == "free" and data.price_minor != 0:
        raise HTTPException(422, "The Free plan must stay free.")
    before = plan_out(plan)
    for key, value in data.model_dump().items():
        setattr(plan, key, value or None if key == "razorpay_plan_id" else value)
    audit(db, "plan.updated", actor=owner, before=before, after=data.model_dump())
    await db.commit()
    return {**plan_out(plan), "razorpay_plan_id": plan.razorpay_plan_id}


@router.get("/audit")
async def audit_log(
    organization_id: UUID | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Owner,
    db: AsyncSession = Db,
) -> list[dict]:
    query = select(PlatformAuditEvent).order_by(PlatformAuditEvent.created_at.desc()).limit(limit)
    if organization_id:
        query = query.where(PlatformAuditEvent.organization_id == organization_id)
    rows = (await db.scalars(query)).all()
    actors = {
        user.id: user.email
        for user in (
            await db.scalars(
                select(User).where(User.id.in_({row.actor_id for row in rows if row.actor_id}))
            )
        ).all()
    }
    return [
        {
            "id": str(row.id),
            "action": row.action,
            "actor": actors.get(row.actor_id) if row.actor_id else "system",
            "organization_id": str(row.organization_id) if row.organization_id else None,
            "detail": row.detail,
            "created_at": row.created_at,
        }
        for row in rows
    ]
