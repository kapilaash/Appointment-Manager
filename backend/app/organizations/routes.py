"""An organisation's own page for its admins: details, plan, seat usage and seat requests."""

import base64
import binascii
from datetime import UTC, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, null, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user, require_admin
from app.core.config import settings
from app.custom_fields.models import CustomField
from app.db.session import get_db_session
from app.notifications.models import PushSubscription
from app.organizations.access import coach_is_active_here
from app.organizations.export import build_export
from app.organizations.models import Organization, Plan, SeatRequest
from app.organizations.service import audit, seat_usage
from app.organizations.terms import DEFAULTS as DEFAULT_TERMS
from app.scheduling import bookings
from app.scheduling.models import Appointment, AvailabilityRule, OutboxEvent
from app.users.models import Instructor, User

router = APIRouter(prefix="/api/v1/organization", tags=["Organisation"])

SEAT_REQUESTED = "platform.seat_request_submitted"


def plan_out(plan: Plan) -> dict[str, Any]:
    return {
        "id": str(plan.id),
        "code": plan.code,
        "name": plan.name,
        "price_minor": plan.price_minor,
        "currency": plan.currency,
        "billing_interval": plan.billing_interval,
        "max_admins": plan.max_admins,
        "max_coaches": plan.max_coaches,
        "is_public": plan.is_public,
        "online_payment": bool(plan.razorpay_plan_id),
    }


def seat_request_out(item: SeatRequest) -> dict[str, Any]:
    return {
        "id": str(item.id),
        "extra_admins": item.extra_admins,
        "extra_coaches": item.extra_coaches,
        "note": item.note,
        "status": item.status,
        "review_note": item.review_note,
        "created_at": item.created_at,
        "reviewed_at": item.reviewed_at,
    }


async def organization_out(db: AsyncSession, organization: Organization) -> dict[str, Any]:
    usage = await seat_usage(db, organization)
    return {
        "id": str(organization.id),
        "name": organization.name,
        "slug": organization.slug,
        "status": organization.status,
        "country_code": organization.country_code,
        "timezone": organization.timezone,
        "contact_phone": organization.contact_phone,
        "reference_prefix": organization.reference_prefix,
        "booking_url": f"{settings.FRONTEND_URL.rstrip('/')}/{organization.slug}/book",
        "terms": organization.terms,
        "branding": organization.branding,
        "plan": plan_out(organization.plan),
        "extra_admins": organization.extra_admins,
        "extra_coaches": organization.extra_coaches,
        "usage": usage.as_dict(),
        "subscription_status": organization.subscription_status,
        "current_period_end": organization.current_period_end,
        "created_at": organization.created_at,
    }


async def _organization(db: AsyncSession, user: User) -> Organization:
    organization = await db.get(Organization, user.organization_id)
    if organization is None:
        raise HTTPException(404, "Organisation not found")
    return organization


@router.get("")
async def my_organization(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db_session)
) -> dict:
    return await organization_out(db, await _organization(db, user))


class OrganizationUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    contact_phone: str | None = Field(default=None, max_length=40)
    timezone: str | None = Field(default=None, max_length=80)
    country_code: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    staff_term: str | None = Field(default=None, min_length=2, max_length=40)
    staff_term_plural: str | None = Field(default=None, min_length=2, max_length=40)
    client_term: str | None = Field(default=None, min_length=2, max_length=40)
    client_term_plural: str | None = Field(default=None, min_length=2, max_length=40)
    session_term: str | None = Field(default=None, min_length=2, max_length=40)
    session_term_plural: str | None = Field(default=None, min_length=2, max_length=40)

    @field_validator(
        "staff_term",
        "staff_term_plural",
        "client_term",
        "client_term_plural",
        "session_term",
        "session_term_plural",
    )
    @classmethod
    def clean_term(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = " ".join(value.split())
        if len(value) < 2 or not all(char.isalpha() or char in " -'" for char in value):
            raise ValueError("Use letters only, e.g. Teacher")
        # Capitalise the first letter only, so "DJ" or "iOS developer" keep their spelling.
        return value[0].upper() + value[1:]

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Choose a valid time zone") from exc
        return value

    @field_validator("contact_phone")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return bookings.normalize_phone(value, None) if value.strip() else ""


@router.patch("")
async def update_organization(
    data: OrganizationUpdateIn,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    organization = await _organization(db, user)
    changes = data.model_dump(exclude_none=True)
    if "name" in changes:
        changes["name"] = " ".join(changes["name"].split())
    if "contact_phone" in changes:
        changes["contact_phone"] = changes["contact_phone"] or None
    for key, value in changes.items():
        setattr(organization, key, value)
    await db.commit()
    return await organization_out(db, organization)


@router.get("/plans")
async def available_plans(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db_session)
) -> list[dict]:
    plans = await db.scalars(
        select(Plan).where(Plan.is_public.is_(True)).order_by(Plan.price_minor)
    )
    return [plan_out(plan) for plan in plans]


@router.get("/seat-requests")
async def seat_requests(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> list[dict]:
    rows = await db.scalars(
        select(SeatRequest)
        .where(SeatRequest.organization_id == user.organization_id)
        .order_by(SeatRequest.created_at.desc())
        .limit(50)
    )
    return [seat_request_out(item) for item in rows]


class SeatRequestIn(BaseModel):
    extra_admins: int = Field(default=0, ge=0, le=50)
    extra_coaches: int = Field(default=0, ge=0, le=500)
    note: str | None = Field(default=None, max_length=1000)


@router.post("/seat-requests", status_code=201)
async def request_seats(
    data: SeatRequestIn,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """Ask the platform owner for more admin or coach seats on the current plan."""
    if data.extra_admins + data.extra_coaches == 0:
        raise HTTPException(422, "Ask for at least one more admin or coach seat.")
    item = SeatRequest(
        organization_id=user.organization_id,
        requested_by=user.id,
        extra_admins=data.extra_admins,
        extra_coaches=data.extra_coaches,
        note=(data.note or "").strip() or None,
    )
    db.add(item)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "You already have a seat request waiting.") from exc
    audit(
        db,
        "seat_request.submitted",
        actor=user,
        organization_id=user.organization_id,
        extra_admins=data.extra_admins,
        extra_coaches=data.extra_coaches,
    )
    db.add(
        OutboxEvent(
            event_type=SEAT_REQUESTED,
            aggregate_id=item.id,
            payload={"organization_id": str(user.organization_id)},
            processing_status="pending",
            attempt_count=0,
            # Addressed to the platform owner: explicitly no organisation (not the default).
            organization_id=null(),
        )
    )
    await db.commit()
    return seat_request_out(item)


@router.post("/seat-requests/{request_id}/withdraw")
async def withdraw_seat_request(
    request_id: UUID,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    item = await db.scalar(
        select(SeatRequest).where(
            SeatRequest.id == request_id,
            SeatRequest.organization_id == user.organization_id,
            SeatRequest.status == "pending",
        )
    )
    if item is None:
        raise HTTPException(404, "No waiting seat request to withdraw")
    item.status = "withdrawn"
    await db.commit()
    return seat_request_out(item)


@router.get("/export")
async def export_organization(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> Response:
    """Download everything this organisation has stored (data portability)."""
    organization = await _organization(db, user)
    content = await build_export(db, organization)
    audit(db, "organization.exported", actor=user, organization_id=organization.id)
    await db.commit()
    stamp = datetime.now(UTC).strftime("%Y-%m-%d")
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{organization.slug}-export-{stamp}.zip"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/getting-started")
async def getting_started(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict[str, Any]:
    """Which first-week steps this organisation has done (for the dashboard checklist)."""
    organization = await _organization(db, user)
    staff = await db.scalar(
        select(func.count())
        .select_from(Instructor)
        .join(User, User.id == Instructor.user_id)
        .where(coach_is_active_here())
    )
    hours = await db.scalar(select(func.count(func.distinct(AvailabilityRule.instructor_id))))
    fields = await db.scalar(
        select(func.count()).select_from(CustomField).where(CustomField.archived_at.is_(None))
    )
    devices = await db.scalar(
        select(func.count())
        .select_from(PushSubscription)
        .where(PushSubscription.user_id == user.id)
    )
    bookings = await db.scalar(select(func.count()).select_from(Appointment))
    return {
        "staff_added": bool(staff),
        "hours_set": bool(hours),
        "words_chosen": organization.terms != DEFAULT_TERMS,
        "fields_set_up": bool(fields),
        "notifications_on": bool(devices),
        "first_booking": bool(bookings),
    }


# --- Branding


class BrandingIn(BaseModel):
    brand_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class LogoIn(BaseModel):
    # A data URL from the browser, e.g. "data:image/png;base64,...". The page resizes the image
    # first, so it is small.
    data_url: str = Field(max_length=400_000)


LOGO_MAX_BYTES = 256 * 1024
# Only plain images (never SVG, which can carry scripts). Checked by content, not by name.
LOGO_SIGNATURES = {
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/webp": (b"RIFF",),
}


def _logo_from_data_url(data_url: str) -> tuple[bytes, str]:
    header, _, encoded = data_url.partition(",")
    content_type = header.removeprefix("data:").removesuffix(";base64")
    if content_type not in LOGO_SIGNATURES or not header.endswith(";base64"):
        raise HTTPException(422, "Use a PNG, JPEG or WebP image")
    try:
        content = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, "The image couldn't be read") from exc
    if len(content) > LOGO_MAX_BYTES:
        raise HTTPException(422, "Use an image under 256 KB")
    if not content.startswith(LOGO_SIGNATURES[content_type]) or (
        content_type == "image/webp" and content[8:12] != b"WEBP"
    ):
        raise HTTPException(422, "The file doesn't look like that kind of image")
    return content, content_type


@router.put("/branding")
async def update_branding(
    data: BrandingIn,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    organization = await _organization(db, user)
    organization.brand_color = data.brand_color.lower() if data.brand_color else None
    await db.commit()
    return organization.branding


@router.put("/logo")
async def upload_logo(
    data: LogoIn, user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict:
    organization = await _organization(db, user)
    organization.logo, organization.logo_type = _logo_from_data_url(data.data_url)
    organization.logo_updated_at = datetime.now(UTC)
    await db.commit()
    return organization.branding


@router.delete("/logo")
async def remove_logo(
    user: User = Depends(require_admin), db: AsyncSession = Depends(get_db_session)
) -> dict:
    organization = await _organization(db, user)
    organization.logo = None
    organization.logo_type = None
    organization.logo_updated_at = None
    await db.commit()
    return organization.branding
