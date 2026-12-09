"""Reminders before bookings: each mark once, skipped for last-minute bookings, reset on a move.

Runs against PostgreSQL (skipped without TEST_DATABASE_URL).
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select

from app.notifications import booking_texts as texts
from app.scheduling import reminders
from app.scheduling.models import Appointment, OutboxEvent, Student
from tests import test_booking_requests as base

world = base.world
client = base.client
emails = base.emails


async def make_booking(world, starts: datetime, *, created: datetime) -> str:
    async with world.sessions() as db:
        student = Student(
            name="Asha Kumar", phone="+919876543210", email="asha@example.test", timezone="UTC"
        )
        db.add(student)
        await db.flush()
        appointment = Appointment(
            instructor_id=world.coach.id,
            student_id=student.id,
            starts_at=starts,
            ends_at=starts + timedelta(hours=1),
            occupied_from=starts,
            occupied_until=starts + timedelta(hours=1),
            status="confirmed",
            idempotency_key=str(uuid4()),
            created_at=created,
        )
        db.add(appointment)
        await db.commit()
        return str(appointment.id)


async def reminder_events(world, appointment_id: str) -> list[str]:
    async with world.sessions() as db:
        events = (
            await db.scalars(
                select(OutboxEvent).where(
                    OutboxEvent.event_type == texts.REMINDER,
                    OutboxEvent.aggregate_id == appointment_id,
                )
            )
        ).all()
        return [event.payload["hours"] for event in events]


async def run(world, now: datetime) -> int:
    async with world.sessions() as db:
        return await reminders.queue_due_reminders(db, now=now)


async def test_each_reminder_is_sent_once_at_its_time(world) -> None:
    starts = datetime.now(UTC).replace(microsecond=0) + timedelta(days=30)
    booked = await make_booking(world, starts, created=starts - timedelta(days=10))
    assert await run(world, starts - timedelta(hours=30)) == 0  # too early
    await run(world, starts - timedelta(hours=23))
    await run(world, starts - timedelta(hours=22))  # already sent: nothing new
    assert await reminder_events(world, booked) == ["24"]
    await run(world, starts - timedelta(hours=1, minutes=50))
    assert sorted(await reminder_events(world, booked)) == ["2", "24"]


async def test_last_minute_bookings_skip_reminders_already_covered(world) -> None:
    starts = datetime.now(UTC).replace(microsecond=0) + timedelta(days=40)
    # Booked 5 hours before: no 24-hour reminder, but the 2-hour one still comes.
    booked = await make_booking(world, starts, created=starts - timedelta(hours=5))
    await run(world, starts - timedelta(hours=4))
    assert await reminder_events(world, booked) == []
    await run(world, starts - timedelta(hours=1))
    assert await reminder_events(world, booked) == ["2"]


async def test_reminder_reaches_the_client(world, emails, monkeypatch) -> None:
    from app.core.config import settings
    from app.workers import main as worker

    monkeypatch.setattr(settings, "EMAIL_ENABLED", True)
    starts = datetime.now(UTC).replace(microsecond=0) + timedelta(days=50)
    booked = await make_booking(world, starts, created=starts - timedelta(days=3))
    await run(world, starts - timedelta(hours=20))
    async with world.sessions() as db:
        event = await db.scalar(
            select(OutboxEvent).where(
                OutboxEvent.event_type == texts.REMINDER, OutboxEvent.aggregate_id == booked
            )
        )
        assert event is not None
        await worker._deliver_booking_event(
            db,
            event_key=str(event.id),
            event_type=event.event_type,
            appointment_id=event.aggregate_id,
            payload=dict(event.payload),
        )
    assert ("asha@example.test", "Reminder: your appointment with Chess Org") in emails
