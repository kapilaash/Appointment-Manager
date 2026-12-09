"""Erasing a client's personal data (on an admin's action or the client's own request).

Bookings stay as anonymous history (times, staff member, status) so schedules and statistics
remain correct; everything that identifies the client is removed. India's DPDP Act and GDPR
both give people this right.
"""

from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.notifications.models import PushSubscription
from app.scheduling import bookings
from app.scheduling.models import (
    BLOCKING_STATUSES,
    Appointment,
    BookingAccessToken,
    NotificationEvent,
    OutboxEvent,
    Student,
)


async def has_upcoming(db: AsyncSession, student: Student) -> bool:
    count = await db.scalar(
        select(func.count(Appointment.id)).where(
            Appointment.student_id == student.id,
            Appointment.status.in_(BLOCKING_STATUSES),
            Appointment.ends_at > datetime.now(UTC),
        )
    )
    return bool(count)


async def erase_client(db: AsyncSession, student: Student) -> None:
    """Remove the client and anything on their bookings that identifies them; commits."""
    if await has_upcoming(db, student):
        raise HTTPException(
            409, "Cancel or reschedule active and future bookings before deleting these details"
        )
    appointment_ids = list(
        await db.scalars(select(Appointment.id).where(Appointment.student_id == student.id))
    )
    if appointment_ids:
        await db.execute(
            delete(NotificationEvent).where(
                NotificationEvent.appointment_id.in_(appointment_ids),
                NotificationEvent.recipient == student.email,
            )
        )
        # The client's status links and followed devices identify them too.
        await db.execute(
            delete(BookingAccessToken).where(BookingAccessToken.appointment_id.in_(appointment_ids))
        )
        await db.execute(
            delete(PushSubscription).where(PushSubscription.appointment_id.in_(appointment_ids))
        )
        appointments = (
            await db.scalars(select(Appointment).where(Appointment.id.in_(appointment_ids)))
        ).all()
        for appointment in appointments:
            appointment.student_id = None
            appointment.notes = None
            appointment.cancellation_reason = None
            appointment.reschedule_reason = None
            appointment.decline_reason = None
            # Answers to the organisation's questions can be personal too.
            appointment.custom_answers = []
            appointment.match_override = None
        await db.flush()
        pending_events = (
            await db.scalars(
                select(OutboxEvent).where(
                    OutboxEvent.aggregate_id.in_(appointment_ids),
                    OutboxEvent.event_type.in_(["booking.cancelled", "booking.rescheduled"]),
                    OutboxEvent.processing_status.in_(["pending", "processing"]),
                )
            )
        ).all()
        for event in pending_events:
            event.payload = {key: value for key, value in event.payload.items() if key != "reason"}
        for appointment_id in appointment_ids:
            bookings.queue_search_sync(db, appointment_id)
    await db.delete(student)
    await db.commit()
