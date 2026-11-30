"""Admins confirm or decline client booking requests; clients follow them via a private link."""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.dependencies import require_admin
from app.core.config import settings
from app.db.session import get_db_session
from app.notifications.models import PushSubscription
from app.notifications.push import push_enabled
from app.organizations.access import coach_active
from app.organizations.models import Organization
from app.scheduling import bookings
from app.scheduling.academy_settings import load_academy_settings
from app.scheduling.models import Appointment
from app.scheduling.routes import _appointment_out, _enforce_public_rate_limit
from app.users.models import Instructor, User

router = APIRouter(prefix="/api/v1", tags=["Booking requests"])

# What a client is told next, per status, on their status page.
NEXT_STEPS = {
    "requested": "Your request has been sent. The academy will contact you by WhatsApp or "
    "phone to confirm it.",
    "confirmed": "Your demo class is confirmed. See you there!",
    "declined": "The academy couldn't confirm this time. You're welcome to book another one.",
    "expired": "This request wasn't confirmed in time, so the slot was released. Please book a "
    "new time or contact the academy.",
    "cancelled": "This demo class was cancelled.",
    "completed": "This demo class has taken place. Thank you!",
}


class DeclineIn(BaseModel):
    reason: str | None = Field(default=None, max_length=1000)

    @field_validator("reason")
    @classmethod
    def clean(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None


class PushKeysIn(BaseModel):
    p256dh: str = Field(min_length=20, max_length=200)
    auth: str = Field(min_length=8, max_length=100)


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2000)
    keys: PushKeysIn

    @field_validator("endpoint")
    @classmethod
    def https_only(cls, value: str) -> str:
        if not value.startswith("https://"):
            raise ValueError("Push endpoints must use HTTPS")
        return value


async def _coach_still_available(db: AsyncSession, appointment: Appointment) -> None:
    coach = await db.get(Instructor, appointment.instructor_id)
    if coach is None or not await coach_active(db, coach):
        raise HTTPException(409, "This coach is no longer active. Decline the request instead.")


@router.post("/appointments/{appointment_id}/confirm")
async def confirm_booking_request(
    appointment_id: UUID,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    appointment = await bookings.locked_request(db, appointment_id)
    await _coach_still_available(db, appointment)
    bookings.confirm_request(db, appointment)
    await db.commit()
    return await _appointment_out(db, await _with_student(db, appointment_id))


@router.post("/appointments/{appointment_id}/decline")
async def decline_booking_request(
    appointment_id: UUID,
    data: DeclineIn,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    appointment = await bookings.locked_request(db, appointment_id)
    bookings.decline_request(db, appointment, data.reason)
    await db.commit()
    return await _appointment_out(db, await _with_student(db, appointment_id))


async def _with_student(db: AsyncSession, appointment_id: UUID) -> Appointment:
    appointment = await db.scalar(
        select(Appointment)
        .options(selectinload(Appointment.student))
        .where(Appointment.id == appointment_id)
        .execution_options(populate_existing=True)
    )
    assert appointment is not None
    return appointment


async def _booking_for_token(db: AsyncSession, token: str) -> Appointment:
    appointment = await bookings.appointment_for_status_token(db, token)
    if appointment is None:
        # Same answer for wrong, expired and removed links.
        raise HTTPException(404, "This booking link is not valid or has expired")
    return appointment


@router.get("/public/bookings/status")
async def public_booking_status(
    request: Request,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    await _enforce_public_rate_limit(request, scope="status", limit=60, window_seconds=60)
    appointment = await _with_student(db, (await _booking_for_token(db, token)).id)
    coach = await db.get(Instructor, appointment.instructor_id)
    organization = await db.get(Organization, appointment.organization_id)
    academy = await load_academy_settings(db)
    student = appointment.student
    status = appointment.status
    return {
        "reference": appointment.reference,
        "organization_name": organization.name if organization else "",
        "status": status,
        "next_steps": NEXT_STEPS.get(status, ""),
        "starts_at": appointment.starts_at,
        "ends_at": appointment.ends_at,
        "client_timezone": student.timezone if student else "UTC",
        "client_first_name": (student.name.split() or [""])[0] if student else "",
        "coach_name": coach.display_name if coach else "Coach",
        "hold_expires_at": appointment.hold_expires_at,
        "reason": appointment.decline_reason
        if status == "declined"
        else appointment.cancellation_reason
        if status == "cancelled"
        else appointment.reschedule_reason,
        "meeting_url": appointment.meeting_url if status == "confirmed" else None,
        "academy_contact_phone": academy["academy_contact_phone"] or None,
        "push_public_key": settings.VAPID_PUBLIC_KEY if push_enabled() else None,
    }


@router.post("/public/bookings/push-subscriptions", status_code=204)
async def follow_booking_on_this_device(
    data: PushSubscriptionIn,
    request: Request,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    await _enforce_public_rate_limit(request, scope="push", limit=10, window_seconds=3600)
    if not push_enabled():
        raise HTTPException(503, "Notifications aren't available right now")
    appointment = await _booking_for_token(db, token)
    await db.execute(
        insert(PushSubscription)
        .values(
            appointment_id=appointment.id,
            endpoint=data.endpoint,
            p256dh=data.keys.p256dh,
            auth=data.keys.auth,
            device_label="Client device",
        )
        .on_conflict_do_update(
            index_elements=["endpoint"],
            set_={
                "appointment_id": appointment.id,
                "user_id": None,
                "p256dh": data.keys.p256dh,
                "auth": data.keys.auth,
                "failure_count": 0,
            },
            # A staff member's own device stays theirs.
            where=PushSubscription.user_id.is_(None),
        )
    )
    await db.commit()
