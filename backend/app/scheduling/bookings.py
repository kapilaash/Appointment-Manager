"""Client booking requests: hold, confirm, decline, expire, and private status links."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import phonenumbers
from fastapi import HTTPException
from sqlalchemy import select

from app.auth.tokens import issue_token, token_digest
from app.notifications import booking_texts as texts
from app.scheduling.models import Appointment, BookingAccessToken, OutboxEvent
from app.search.meili import SEARCH_EVENT_TYPE

# A status link keeps working this long after the class ends (then housekeeping removes it).
STATUS_LINK_DAYS_AFTER_CLASS = 30


def queue_search_sync(db: Any, appointment_id: UUID) -> None:
    db.add(
        OutboxEvent(
            event_type=SEARCH_EVENT_TYPE,
            aggregate_id=appointment_id,
            payload={"appointment_id": str(appointment_id)},
            processing_status="pending",
            attempt_count=0,
        )
    )


def queue_booking_event(db: Any, event_type: str, appointment: Appointment, **extra: str) -> None:
    db.add(
        OutboxEvent(
            event_type=event_type,
            aggregate_id=appointment.id,
            payload={"appointment_id": str(appointment.id), **extra},
            processing_status="pending",
            attempt_count=0,
        )
    )
    queue_search_sync(db, appointment.id)


def normalize_phone(raw: str, country_code: str | None) -> str:
    """Return the number in international E.164 form (+919876543210) or raise ValueError."""
    try:
        number = phonenumbers.parse(raw, (country_code or "").upper() or None)
    except phonenumbers.NumberParseException as exc:
        raise ValueError(
            "Enter a phone number with its country code, e.g. +91 98765 43210"
        ) from exc
    if not phonenumbers.is_valid_number(number):
        raise ValueError("This phone number doesn't look right. Check the digits and country.")
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


async def issue_status_link(db: Any, appointment: Appointment) -> str:
    """Create the secret behind /booking-status#<token>; only its hash is stored."""
    raw, digest = issue_token()
    db.add(
        BookingAccessToken(
            appointment_id=appointment.id,
            token_hash=digest,
            expires_at=appointment.ends_at + timedelta(days=STATUS_LINK_DAYS_AFTER_CLASS),
        )
    )
    return raw


async def appointment_for_status_token(db: Any, raw: str) -> Appointment | None:
    if not raw or len(raw) > 200:
        return None
    access = await db.scalar(
        select(BookingAccessToken).where(
            BookingAccessToken.token_hash == token_digest(raw),
            BookingAccessToken.expires_at > datetime.now(UTC),
        )
    )
    if access is None:
        return None
    return await db.get(Appointment, access.appointment_id)


async def locked_request(db: Any, appointment_id: UUID) -> Appointment:
    appointment = await db.scalar(
        select(Appointment).where(Appointment.id == appointment_id).with_for_update()
    )
    if appointment is None:
        raise HTTPException(404, "Booking not found")
    if appointment.status == "expired" or (
        appointment.status == "requested"
        and appointment.hold_expires_at is not None
        and appointment.hold_expires_at <= datetime.now(UTC)
    ):
        raise HTTPException(409, "This request has expired and its slot was released")
    if appointment.status != "requested":
        raise HTTPException(409, f"This booking is already {appointment.status}")
    return appointment


def confirm_request(db: Any, appointment: Appointment) -> None:
    appointment.status = "confirmed"
    appointment.hold_expires_at = None
    queue_booking_event(db, texts.CONFIRMED, appointment)


def decline_request(db: Any, appointment: Appointment, reason: str | None) -> None:
    appointment.status = "declined"
    appointment.hold_expires_at = None
    appointment.decline_reason = reason or None
    queue_booking_event(db, texts.DECLINED, appointment, **({"reason": reason} if reason else {}))


async def expire_overdue_requests(db: Any, *, now: datetime | None = None, batch: int = 100) -> int:
    """Release the slots of requests nobody answered in time. Safe to run concurrently."""
    moment = now or datetime.now(UTC)
    overdue = (
        await db.scalars(
            select(Appointment)
            .where(Appointment.status == "requested", Appointment.hold_expires_at <= moment)
            .order_by(Appointment.hold_expires_at)
            .limit(batch)
            .with_for_update(skip_locked=True)
        )
    ).all()
    for appointment in overdue:
        appointment.status = "expired"
        appointment.hold_expires_at = None
        queue_booking_event(db, texts.EXPIRED, appointment)
    await db.commit()
    return len(overdue)
