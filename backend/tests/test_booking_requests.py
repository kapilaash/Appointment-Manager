"""Client bookings are requests an admin confirms; staff are alerted by bell and push.

Runs the real routes and worker delivery against PostgreSQL (skipped without
TEST_DATABASE_URL). Push services and SMTP are replaced by in-memory fakes.
"""

import itertools
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import Depends
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import selectinload

from app.auth.dependencies import get_current_user
from app.core.config import settings
from app.db.session import get_db_session
from app.main import app
from app.notifications import delivery, push
from app.notifications.models import Notification, PushSubscription
from app.notifications.push import PushOutcome
from app.scheduling import bookings, routes
from app.scheduling.models import (
    Appointment,
    AvailabilityRule,
    NotificationEvent,
    OutboxEvent,
)
from app.users.models import Instructor, User, UserRole
from app.workers import main as worker

ENDPOINT = "https://push.example.com/send/"
_phones = itertools.count(1)


def new_phone() -> str:
    """A different valid Indian mobile number for each booking (local format, as a parent types it)."""
    return f"098{next(_phones):08d}"


class AllowAll:
    async def eval(self, *_args: object) -> int:
        return 1


@pytest.fixture
async def world(sessions: async_sessionmaker[AsyncSession], monkeypatch) -> AsyncIterator:
    monkeypatch.setattr(routes, "get_redis_client", lambda: AllowAll())
    async with sessions() as db:
        admin = User(
            email=f"admin-{uuid4()}@example.test",
            password_hash="x",
            role=UserRole.ADMIN,
            full_name="Admin",
        )
        coach_user = User(
            email=f"coach-{uuid4()}@example.test",
            password_hash="x",
            role=UserRole.INSTRUCTOR,
            full_name="Coach",
        )
        db.add_all([admin, coach_user])
        await db.flush()
        coach = Instructor(
            user_id=coach_user.id,
            display_name="Coach Asha",
            timezone="Asia/Kolkata",
            country_code="IN",
        )
        db.add(coach)
        await db.flush()
        db.add_all(
            AvailabilityRule(
                instructor_id=coach.id,
                day_of_week=day,
                start_local_time=time(0),
                end_local_time=time(23, 59),
            )
            for day in range(7)
        )
        await db.commit()
    acting = SimpleNamespace(user=admin)

    async def override_session() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            yield session

    async def override_user(db: AsyncSession = Depends(get_db_session)) -> User:
        user = await db.scalar(
            select(User)
            .options(selectinload(User.instructor_profile))
            .where(User.id == acting.user.id)
        )
        assert user is not None
        return user

    app.dependency_overrides[get_db_session] = override_session
    app.dependency_overrides[get_current_user] = override_user
    yield SimpleNamespace(
        admin=admin, coach_user=coach_user, coach=coach, acting=acting, sessions=sessions
    )
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


@pytest.fixture
def pushes(monkeypatch) -> list[tuple[str, str]]:
    """Turn push on with throwaway keys and record (endpoint, title) instead of sending."""
    public, private = push.generate_vapid_keys()
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", public)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", private)
    sent: list[tuple[str, str]] = []

    async def fake_send(*, endpoint, p256dh, auth, message):
        sent.append((endpoint, message.title))
        return PushOutcome.GONE if endpoint.endswith("gone") else PushOutcome.DELIVERED

    monkeypatch.setattr(delivery, "send_push", fake_send)
    return sent


@pytest.fixture
def emails(monkeypatch) -> list[tuple[str, str]]:
    sent: list[tuple[str, str]] = []

    async def capture(message) -> None:
        sent.append((message["To"], message["Subject"]))

    monkeypatch.setattr(worker, "send_message", capture)
    return sent


def next_slot(days: int = 3, hour: int = 10) -> datetime:
    # Coach is in India; 10:00 there on a day well inside the booking window.
    day = date.today() + timedelta(days=days)
    return datetime.combine(day, time(hour), UTC) - timedelta(hours=5, minutes=30)


def booking_body(world, starts: datetime, **student) -> dict:
    return {
        "instructor_id": str(world.coach.id),
        "starts_at": starts.isoformat(),
        "duration_minutes": 60,
        "student": {
            "name": "Priya Sharma",
            "country_code": "IN",
            "timezone": "Asia/Kolkata",
            "phone": new_phone(),
            **student,
        },
    }


async def book(client, world, starts: datetime | None = None, **student) -> httpx.Response:
    return await client.post(
        "/api/v1/public/appointments",
        json=booking_body(world, starts or next_slot(), **student),
        headers={"Idempotency-Key": str(uuid4())},
    )


async def deliver(world, *receipts: dict) -> None:
    """Run these bookings' pending notification events through the worker's delivery path."""
    ids = [receipt["id"] for receipt in receipts]
    async with world.sessions() as db:
        events = (
            await db.scalars(
                select(OutboxEvent)
                .where(OutboxEvent.event_type.like("booking.%"), OutboxEvent.aggregate_id.in_(ids))
                .order_by(OutboxEvent.created_at)
            )
        ).all()
        for event in events:
            await worker._deliver_booking_event(
                db,
                event_key=str(event.id),
                event_type=event.event_type,
                appointment_id=event.aggregate_id,
                payload=dict(event.payload),
            )


async def test_public_booking_is_a_request_that_holds_the_slot(world, client) -> None:
    starts = next_slot()
    response = await book(client, world, starts)
    assert response.status_code == 201, response.text
    receipt = response.json()
    assert receipt["status"] == "requested"
    assert receipt["reference"].startswith("TCA-") and len(receipt["reference"]) == 10
    assert receipt["status_token"] and receipt["hold_expires_at"]
    assert "student" not in receipt  # no contact data echoed publicly

    async with world.sessions() as db:
        stored = await db.get(
            Appointment, receipt["id"], options=[selectinload(Appointment.student)]
        )
        assert stored.student.phone.startswith("+9198")  # normalised to E.164
        assert stored.student.email is None

    # The held slot is no longer offered, and a second request for it is refused.
    local_day = (starts + timedelta(hours=5, minutes=30)).date().isoformat()
    slots = (
        await client.get(
            f"/api/v1/public/instructors/{world.coach.id}/available-slots",
            params={"start_date": local_day, "end_date": local_day},
        )
    ).json()["slots"]
    assert starts.isoformat().replace("+00:00", "Z") not in slots
    assert (await book(client, world, starts)).status_code == 409


async def test_public_booking_needs_a_valid_phone_but_not_an_email(world, client) -> None:
    assert (await book(client, world, phone="12")).status_code == 422
    no_phone = booking_body(world, next_slot())
    del no_phone["student"]["phone"]
    response = await client.post(
        "/api/v1/public/appointments",
        json=no_phone,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422
    assert (await book(client, world, next_slot(4), email="p@example.com")).status_code == 201


async def test_status_link_shows_progress_and_rejects_wrong_tokens(world, client) -> None:
    receipt = (await book(client, world)).json()
    token = receipt["status_token"]

    status = await client.get("/api/v1/public/bookings/status", headers={"X-Booking-Token": token})
    assert status.status_code == 200
    body = status.json()
    assert body["status"] == "requested"
    assert body["reference"] == receipt["reference"]
    assert body["coach_name"] == "Coach Asha"
    assert "+9198" not in str(body)  # the client's own number is never shown back

    wrong = await client.get(
        "/api/v1/public/bookings/status", headers={"X-Booking-Token": "x" * 43}
    )
    assert wrong.status_code == 404


async def test_admin_confirms_or_declines_and_declining_frees_the_slot(world, client) -> None:
    first = (await book(client, world, next_slot(5))).json()
    second = (await book(client, world, next_slot(6))).json()

    world.acting.user = world.coach_user  # coaches can't decide
    assert (await client.post(f"/api/v1/appointments/{first['id']}/confirm")).status_code == 403

    world.acting.user = world.admin
    confirmed = await client.post(f"/api/v1/appointments/{first['id']}/confirm")
    assert confirmed.status_code == 200 and confirmed.json()["status"] == "confirmed"
    again = await client.post(f"/api/v1/appointments/{first['id']}/confirm")
    assert again.status_code == 409

    declined = await client.post(
        f"/api/v1/appointments/{second['id']}/decline", json={"reason": "Coach is travelling"}
    )
    assert declined.json()["status"] == "declined"
    # The declined time can be requested again.
    assert (await book(client, world, next_slot(6))).status_code == 201

    status = (
        await client.get(
            "/api/v1/public/bookings/status", headers={"X-Booking-Token": second["status_token"]}
        )
    ).json()
    assert status["status"] == "declined" and status["reason"] == "Coach is travelling"


async def test_unanswered_requests_expire_and_release_their_slot(world, client) -> None:
    receipt = (await book(client, world, next_slot(7))).json()
    async with world.sessions() as db:
        later = datetime.now(UTC) + timedelta(days=2)
        assert await bookings.expire_overdue_requests(db, now=later) >= 1
        stored = await db.get(Appointment, receipt["id"])
        assert stored.status == "expired" and stored.hold_expires_at is None
        events = (
            await db.scalars(
                select(OutboxEvent.event_type).where(OutboxEvent.aggregate_id == stored.id)
            )
        ).all()
        assert "booking.expired" in events
    assert (await client.post(f"/api/v1/appointments/{receipt['id']}/confirm")).status_code == 409
    assert (await book(client, world, next_slot(7))).status_code == 201


async def test_a_request_blocks_an_overlapping_booking_in_the_database(world) -> None:
    starts = next_slot(9)
    async with world.sessions() as db:

        def appointment(status: str) -> Appointment:
            return Appointment(
                instructor_id=world.coach.id,
                starts_at=starts,
                ends_at=starts + timedelta(hours=1),
                occupied_from=starts,
                occupied_until=starts + timedelta(hours=1),
                status=status,
                hold_expires_at=starts if status == "requested" else None,
                idempotency_key=str(uuid4()),
            )

        db.add(appointment("requested"))
        await db.commit()
        db.add(appointment("confirmed"))
        with pytest.raises(IntegrityError):
            await db.commit()


async def test_new_request_alerts_admins_by_bell_and_push_once(
    world, client, pushes, emails
) -> None:
    async with world.sessions() as db:
        db.add_all(
            [
                PushSubscription(
                    user_id=world.admin.id,
                    endpoint=ENDPOINT + "phone",
                    p256dh="k" * 30,
                    auth="a" * 10,
                ),
                PushSubscription(
                    user_id=world.admin.id,
                    endpoint=ENDPOINT + "gone",
                    p256dh="k" * 30,
                    auth="a" * 10,
                ),
            ]
        )
        await db.commit()
    receipt = (await book(client, world, next_slot(10))).json()
    await deliver(world, receipt)
    await deliver(world, receipt)  # a worker retry must not duplicate anything

    async with world.sessions() as db:
        bell = (
            await db.scalars(select(Notification).where(Notification.user_id == world.admin.id))
        ).all()
        devices = (
            await db.scalars(
                select(PushSubscription.endpoint).where(PushSubscription.user_id == world.admin.id)
            )
        ).all()
    assert [n.title for n in bell] == ["New demo request"]
    assert "Priya" in bell[0].body and "+91" not in bell[0].body  # no phone numbers in alerts
    assert pushes.count((ENDPOINT + "phone", "New demo request")) == 1
    assert devices == [ENDPOINT + "phone"]  # the uninstalled device was forgotten
    assert (world.admin.email, "Chess demo class requested") in emails


async def test_with_email_off_nothing_is_emailed_but_staff_are_still_alerted(
    world, client, pushes, emails, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "EMAIL_ENABLED", False)
    receipt = (await book(client, world, next_slot(11), email="parent@example.com")).json()
    await deliver(world, receipt)
    async with world.sessions() as db:
        count = await db.scalar(
            select(func.count(Notification.id)).where(Notification.user_id == world.admin.id)
        )
        email_records = await db.scalar(
            select(func.count(NotificationEvent.id)).where(
                NotificationEvent.channel == "email",
                NotificationEvent.appointment_id == receipt["id"],
            )
        )
    assert emails == []
    assert email_records == 0
    assert count == 1


async def test_people_can_switch_off_a_notification_type(world, client, pushes, emails) -> None:
    async with world.sessions() as db:
        admin = await db.get(User, world.admin.id)
        admin.notification_prefs = {"booking_requests": False}
        await db.commit()
    receipt = (await book(client, world, next_slot(12))).json()
    await deliver(world, receipt)
    async with world.sessions() as db:
        assert (
            await db.scalar(
                select(func.count(Notification.id)).where(Notification.user_id == world.admin.id)
            )
        ) == 0


async def test_bell_api_lists_counts_and_marks_read(world, client, pushes, emails) -> None:
    receipt = (await book(client, world, next_slot(13))).json()
    await deliver(world, receipt)
    assert (await client.get("/api/v1/notifications/unread-count")).json() == {"unread": 1}
    listing = (await client.get("/api/v1/notifications")).json()
    assert listing["items"][0]["link"].startswith("/requests?tab=bookings")
    await client.post("/api/v1/notifications/read-all")
    assert (await client.get("/api/v1/notifications/unread-count")).json() == {"unread": 0}


async def test_staff_register_a_device_and_send_a_test_push(world, client, monkeypatch) -> None:
    public, private = push.generate_vapid_keys()
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", public)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", private)
    sent = []

    async def fake_send(*, endpoint, p256dh, auth, message):
        sent.append(message.title)
        return PushOutcome.DELIVERED

    from app.notifications import routes as notification_routes

    monkeypatch.setattr(notification_routes, "send_push", fake_send)
    device = {"endpoint": ENDPOINT + "laptop", "keys": {"p256dh": "k" * 30, "auth": "a" * 10}}
    added = await client.post(
        "/api/v1/notifications/push/devices",
        json=device,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537"},
    )
    assert added.status_code == 201 and added.json()["label"] == "Chrome on Windows"
    result = (await client.post("/api/v1/notifications/push/test")).json()
    assert result == {"devices": 1, "delivered": 1} and sent == ["Test notification"]
    assert (
        await client.post(
            "/api/v1/notifications/push/devices", json={**device, "endpoint": "http://x"}
        )
    ).status_code == 422


def test_phone_numbers_are_normalised_or_rejected() -> None:
    assert bookings.normalize_phone("098765 43210", "IN") == "+919876543210"
    assert bookings.normalize_phone("+44 20 7946 0958", None) == "+442079460958"
    with pytest.raises(ValueError):
        bookings.normalize_phone("12345", "IN")


async def test_one_phone_number_can_have_only_a_few_requests_waiting(world, client) -> None:
    phone = new_phone()
    for day in (20, 21, 22):
        assert (await book(client, world, next_slot(day), phone=phone)).status_code == 201
    too_many = await book(client, world, next_slot(23), phone=phone)
    assert too_many.status_code == 429
    assert "already have requests waiting" in too_many.json()["detail"]
    assert (await book(client, world, next_slot(23))).status_code == 201  # other families are fine
