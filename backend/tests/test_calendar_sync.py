"""Google Calendar sync against a fake Google: connect, mirror bookings, block busy times.

Runs against PostgreSQL and Redis database 15 (skipped without TEST_DATABASE_URL).
"""

import base64
import json
from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy import select

from app.auth import session_store
from app.calendar_sync import google_calendar as gcal
from app.calendar_sync.models import CalendarEventLink
from app.core.config import settings
from app.notifications import booking_texts as texts
from app.scheduling.models import OutboxEvent
from app.workers import main as worker
from tests import test_booking_requests as base
from tests.test_booking_requests import booking_body, next_slot

world = base.world
client = base.client


def _id_token(email: str) -> str:
    payload = base64.urlsafe_b64encode(
        json.dumps({"email": email, "email_verified": True}).encode()
    ).decode()
    return f"x.{payload.rstrip('=')}.y"


class FakeGoogle:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.busy: list[dict[str, str]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append((request.method, request.url.path))
        if request.url.path == "/token":
            form = parse_qs(request.content.decode())
            if form["grant_type"] == ["authorization_code"]:
                return httpx.Response(
                    200,
                    json={
                        "access_token": "access-1",
                        "refresh_token": "refresh-1",
                        "expires_in": 3600,
                        "scope": gcal.SCOPES,
                        "id_token": _id_token("coach@gmail.example"),
                    },
                )
            return httpx.Response(200, json={"access_token": "access-2", "expires_in": 3600})
        if request.url.path.endswith("/events") and request.method == "POST":
            return httpx.Response(200, json={"id": "event-1"})
        if "/events/" in request.url.path:
            return httpx.Response(204 if request.method == "DELETE" else 200, json={})
        if request.url.path.endswith("/freeBusy"):
            return httpx.Response(200, json={"calendars": {"primary": {"busy": self.busy}}})
        if request.url.path == "/revoke":
            return httpx.Response(200)
        return httpx.Response(404)


@pytest.fixture
async def google(monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "client-id")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "client-secret")
    monkeypatch.setattr(
        settings, "EMAIL_ENABLED", False
    )  # this test is about the calendar, not email
    monkeypatch.setattr(
        gcal, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(fake.handler))
    )
    session_store._redis_client = None
    await session_store.get_redis_client().flushdb()
    yield fake
    await session_store.close_redis_client()


async def deliver_latest(world, event_type: str) -> None:
    async with world.sessions() as db:
        event = await db.scalar(
            select(OutboxEvent)
            .where(OutboxEvent.event_type == event_type)
            .order_by(OutboxEvent.created_at.desc())
        )
        assert event is not None
        await worker._deliver_booking_event(
            db,
            event_key=str(event.id),
            event_type=event.event_type,
            appointment_id=event.aggregate_id,
            payload=dict(event.payload),
        )


async def test_calendar_connects_mirrors_bookings_and_blocks_busy_times(
    world, client, google
) -> None:
    world.acting.user = world.coach_user
    started = (await client.post("/api/v1/calendar/google/connect")).json()["url"]
    state = parse_qs(urlparse(started).query)["state"][0]
    back = await client.get(
        "/api/v1/calendar/google/callback", params={"code": "c", "state": state}
    )
    assert back.status_code == 303 and "calendar=connected" in back.headers["location"]
    status = (await client.get("/api/v1/calendar/google")).json()
    assert status["connected"] and status["account_email"] == "coach@gmail.example"
    # A link can't be reused.
    again = await client.get(
        "/api/v1/calendar/google/callback", params={"code": "c", "state": state}
    )
    assert "calendar=failed" in again.headers["location"]

    # A client's request appears in the coach's Google Calendar, and goes when declined.
    starts = next_slot(days=10)
    receipt = (
        await client.post(
            "/api/v1/public/appointments",
            params={"organization": world.org.slug},
            json=booking_body(world, starts),
            headers={"Idempotency-Key": "calendar-test-0001"},
        )
    ).json()
    await deliver_latest(world, texts.REQUESTED)
    assert ("POST", "/calendar/v3/calendars/primary/events") in google.calls
    async with world.sessions() as db:
        link = await db.scalar(
            select(CalendarEventLink).where(CalendarEventLink.appointment_id == receipt["id"])
        )
        assert link is not None and link.event_id == "event-1"
    world.acting.user = world.admin
    await client.post(f"/api/v1/appointments/{receipt['id']}/decline", json={"reason": "Full"})
    await deliver_latest(world, texts.DECLINED)
    assert ("DELETE", "/calendar/v3/calendars/primary/events/event-1") in google.calls

    # Busy in Google Calendar = not bookable.
    google.busy = [
        {
            "start": starts.isoformat().replace("+00:00", "Z"),
            "end": (starts + timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
        }
    ]
    await session_store.get_redis_client().flushdb()
    day = (starts + timedelta(hours=5, minutes=30)).date().isoformat()
    slots = (
        await client.get(
            f"/api/v1/public/instructors/{world.coach.id}/available-slots",
            params={"start_date": day, "end_date": day, "organization": world.org.slug},
        )
    ).json()["slots"]
    assert starts.isoformat().replace("+00:00", "Z") not in slots
    assert all(not slot.startswith(starts.isoformat()[:16]) for slot in slots)

    world.acting.user = world.coach_user
    assert (await client.delete("/api/v1/calendar/google")).status_code == 204
    assert ("POST", "/revoke") in google.calls
    assert not (await client.get("/api/v1/calendar/google")).json()["connected"]
