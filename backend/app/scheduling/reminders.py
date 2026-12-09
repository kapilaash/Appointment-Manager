"""Reminders before confirmed bookings (by default 24 hours and 2 hours before).

Run every few minutes by the worker. Each reminder mark (e.g. 24) is sent once per booking
time; rescheduling clears the marks so the new time is reminded again. A booking made less
than N hours before it starts skips the N-hour reminder (the confirmation is fresh).
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.notifications import booking_texts as texts
from app.organizations.models import Organization, OrganizationStatus
from app.scheduling import bookings
from app.scheduling.academy_settings import load_academy_settings
from app.scheduling.models import Appointment
from app.tenancy import bind_organization, bypass_scope


async def queue_due_reminders(db: AsyncSession, *, now: datetime | None = None) -> int:
    """Queue reminder events for every organisation; returns how many were queued."""
    current = now or datetime.now(UTC)
    await bypass_scope(db)
    organization_ids = list(
        await db.scalars(
            select(Organization.id).where(Organization.status == OrganizationStatus.ACTIVE.value)
        )
    )
    await db.commit()
    queued = 0
    for organization_id in organization_ids:
        await bind_organization(db, organization_id)
        config = await load_academy_settings(db)
        marks = sorted(
            {
                hours
                for hours in (config["reminder_first_hours"], config["reminder_second_hours"])
                if hours > 0
            },
            reverse=True,
        )
        if not marks:
            await db.commit()
            continue
        due = (
            await db.scalars(
                select(Appointment)
                .where(
                    Appointment.status == "confirmed",
                    Appointment.starts_at > current,
                    Appointment.starts_at <= current + timedelta(hours=marks[0]),
                )
                .with_for_update(skip_locked=True)
            )
        ).all()
        for appointment in due:
            sent = list(appointment.reminders_sent or [])
            until_start = appointment.starts_at - current
            # The closest mark that has been reached; earlier (longer) ones are now moot.
            reached = [hours for hours in marks if until_start <= timedelta(hours=hours)]
            mark = min(reached)
            if mark in sent:
                continue
            new_marks = [hours for hours in reached if hours not in sent]
            booked_recently = appointment.created_at > appointment.starts_at - timedelta(hours=mark)
            appointment.reminders_sent = sorted({*sent, *new_marks}, reverse=True)
            if booked_recently:
                # Booked inside this reminder window: the confirmation is reminder enough.
                continue
            bookings.queue_booking_event(db, texts.REMINDER, appointment, hours=str(mark))
            queued += 1
        await db.commit()
    return queued
