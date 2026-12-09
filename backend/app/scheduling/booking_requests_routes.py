"""Admins confirm or decline client booking requests; clients follow them via a private link."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.dependencies import require_admin
from app.core.config import settings
from app.db.session import get_db_session
from app.notifications import booking_texts
from app.notifications.models import PushSubscription
from app.notifications.push import push_enabled
from app.organizations.access import coach_active
from app.organizations.models import Organization
from app.organizations.terms import Terms, lower
from app.scheduling import bookings, erasure
from app.scheduling.academy_settings import load_academy_settings
from app.scheduling.models import Appointment
from app.scheduling.routes import (
    _appointment_out,
    _enforce_public_rate_limit,
    _slots,
    apply_cancel,
    apply_reschedule,
)
from app.users.models import Instructor, User

router = APIRouter(prefix="/api/v1", tags=["Booking requests"])


# What a client is told next, per status, on their status page.
def next_steps(status: str, organization: str, session: str) -> str:
    return {
        "requested": f"Your request has been sent. {organization} will contact you by WhatsApp "
        "or phone to confirm it.",
        "confirmed": f"Your {session} is confirmed. See you there!",
        "declined": f"{organization} couldn't confirm this time. You're welcome to book another "
        "one.",
        "expired": "This request wasn't confirmed in time, so the slot was released. Please book "
        f"a new time or contact {organization}.",
        "cancelled": f"This {session} was cancelled.",
        "completed": f"This {session} has taken place. Thank you!",
        "no_show": f"This {session} was marked as missed. You're welcome to book again.",
    }.get(status, "")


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
        "terms": organization.terms if organization else None,
        "branding": organization.branding if organization else None,
        "status": status,
        "next_steps": next_steps(
            status,
            organization.name if organization else "The organisation",
            lower(Terms.of(organization).session),
        ),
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
        **client_changes(appointment, academy),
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


@router.post("/public/bookings/erase")
async def erase_my_details(
    request: Request,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> dict[str, str]:
    """A client deletes their own personal details using their private status link.

    The booking stays as anonymous history; the status link stops working afterwards.
    Upcoming bookings must be cancelled first, so the organisation isn't left expecting them.
    """
    await _enforce_public_rate_limit(request, scope="erase", limit=5, window_seconds=3600)
    appointment = await _with_student(db, (await _booking_for_token(db, token)).id)
    if appointment.student is None:
        return {"status": "already_deleted"}
    await erasure.erase_client(db, appointment.student)
    return {"status": "deleted"}


# --- Clients changing their own booking from the status link


def client_changes(appointment: Appointment, academy: dict) -> dict:
    """Whether the client may still cancel or move this booking online, and until when."""
    notice = int(academy["client_change_notice_hours"])
    deadline = appointment.starts_at - timedelta(hours=notice)
    open_status = appointment.status in ("requested", "confirmed")
    allowed = bool(notice) and open_status and datetime.now(UTC) < deadline
    return {
        "can_cancel": allowed,
        # A request isn't confirmed yet: it can be withdrawn, and booked again at another time.
        "can_reschedule": allowed and appointment.status == "confirmed",
        "change_deadline": deadline if notice and open_status else None,
        "change_notice_hours": notice,
    }


async def _changeable(db: AsyncSession, token: str, *, reschedule: bool) -> Appointment:
    appointment = await _with_student(db, (await _booking_for_token(db, token)).id)
    rules = client_changes(appointment, await load_academy_settings(db))
    if not (rules["can_reschedule"] if reschedule else rules["can_cancel"]):
        raise HTTPException(
            409,
            "This booking can no longer be changed online. Please contact the organisation.",
        )
    return appointment


class ClientCancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class ClientRescheduleIn(BaseModel):
    starts_at: datetime
    reason: str | None = Field(default=None, max_length=500)


def _client_reason(prefix: str, note: str | None) -> str:
    note = (note or "").strip()
    return f"{prefix}: {note}" if note else prefix


@router.post("/public/bookings/cancel")
async def client_cancel(
    data: ClientCancelIn,
    request: Request,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> dict[str, str]:
    """The client cancels (or withdraws their request) before the notice deadline."""
    await _enforce_public_rate_limit(request, scope="client-change", limit=10, window_seconds=3600)
    appointment = await _changeable(db, token, reschedule=False)
    reason = _client_reason("Cancelled by the client", data.reason)
    if appointment.status == "requested":
        # Withdrawing a request: free the held time and tell the admins.
        appointment.status = "cancelled"
        appointment.hold_expires_at = None
        appointment.cancellation_reason = reason
        bookings.queue_booking_event(db, booking_texts.CANCELLED, appointment, reason=reason)
    else:
        await apply_cancel(db, appointment, reason)
    await db.commit()
    return {"status": appointment.status}


@router.get("/public/bookings/available-slots")
async def client_reschedule_slots(
    request: Request,
    start_date: date,
    end_date: date,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """Free times with the same staff member and length, for moving this booking."""
    await _enforce_public_rate_limit(request, scope="slots", limit=120, window_seconds=60)
    if end_date < start_date or (end_date - start_date).days > 30:
        raise HTTPException(422, "Date range must be between 0 and 30 days")
    appointment = await _changeable(db, token, reschedule=True)
    coach = await db.get(Instructor, appointment.instructor_id)
    if coach is None:
        raise HTTPException(409, "This booking can no longer be moved online")
    duration = int((appointment.ends_at - appointment.starts_at).total_seconds() // 60)
    notice = timedelta(hours=int((await load_academy_settings(db))["client_change_notice_hours"]))
    slots = await _slots(db, coach, start_date, end_date, duration, appointment.id)
    # Only times far enough ahead that the client could still change them again.
    earliest = datetime.now(UTC) + notice
    return {"timezone": coach.timezone, "slots": [slot for slot in slots if slot >= earliest]}


@router.post("/public/bookings/reschedule")
async def client_reschedule(
    data: ClientRescheduleIn,
    request: Request,
    token: str = Header(alias="X-Booking-Token", min_length=20, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """The client moves a confirmed booking to another free time before the deadline."""
    await _enforce_public_rate_limit(request, scope="client-change", limit=10, window_seconds=3600)
    appointment = await _changeable(db, token, reschedule=True)
    notice = timedelta(hours=int((await load_academy_settings(db))["client_change_notice_hours"]))
    if data.starts_at.tzinfo is None or data.starts_at.astimezone(UTC) < datetime.now(UTC) + notice:
        raise HTTPException(422, "Choose a time further ahead")
    await apply_reschedule(
        db, appointment, data.starts_at, _client_reason("Moved by the client", data.reason)
    )
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "That time was just taken. Choose another.") from exc
    return {"status": appointment.status, "starts_at": appointment.starts_at}
