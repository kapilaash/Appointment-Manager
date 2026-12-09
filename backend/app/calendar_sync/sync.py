"""Glue between bookings and Google Calendar. Never raises: a calendar problem must not break
bookings or notifications."""

from datetime import datetime
from typing import Any
from uuid import UUID

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.session_store import get_redis_client
from app.calendar_sync import google_calendar as gcal

logger = structlog.get_logger(__name__)

# Booking events that remove the mirrored event; the rest create or update it.
REMOVING = {"booking.cancelled", "booking.declined", "booking.expired"}
MIRRORED = REMOVING | {
    "booking.requested",
    "booking.confirmed",
    "booking.created",
    "booking.rescheduled",
}


async def sync_booking(
    db: AsyncSession,
    *,
    staff_user_id: UUID | None,
    appointment: Any,
    event_type: str,
    session_word: str,
    client_name: str,
    organization_name: str,
) -> None:
    if event_type not in MIRRORED:
        return
    try:
        connection = await gcal.connection_for(db, staff_user_id)
        if connection is None:
            return
        meeting = f"\nMeeting link: {appointment.meeting_url}" if appointment.meeting_url else ""
        await gcal.mirror_booking(
            get_redis_client(),
            db,
            connection,
            appointment_id=appointment.id,
            summary=f"{session_word}: {client_name}"
            + (" (waiting for confirmation)" if appointment.status == "requested" else ""),
            description=(
                f"{organization_name}\nBooking reference: {appointment.reference}{meeting}"
            ),
            starts_at=appointment.starts_at,
            ends_at=appointment.ends_at,
            tentative=appointment.status == "requested",
            remove=event_type in REMOVING or appointment.status in ("cancelled", "declined"),
        )
    except Exception as exc:  # noqa: BLE001 - the calendar is a convenience, never a blocker.
        logger.warning("calendar_sync_failed", event_type=event_type, error_type=type(exc).__name__)


async def google_busy(
    db: AsyncSession, user_id: UUID | None, start: datetime, end: datetime
) -> list[tuple[datetime, datetime]]:
    """Busy periods from the person's connected Google Calendar ([] if none or on error)."""
    try:
        connection = await gcal.connection_for(db, user_id)
        if connection is None:
            return []
        return await gcal.busy_times(get_redis_client(), db, connection, start, end)
    except Exception as exc:  # noqa: BLE001 - fall back to the app's own schedule.
        logger.warning("calendar_busy_failed", error_type=type(exc).__name__)
        return []
