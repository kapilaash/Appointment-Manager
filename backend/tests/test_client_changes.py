"""Clients cancel or move their own booking from the status link, before the notice deadline.

Runs against PostgreSQL (skipped without TEST_DATABASE_URL).
"""

from datetime import date, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select

from app.scheduling.models import Appointment
from tests import test_booking_requests as base
from tests.test_booking_requests import booking_body, next_slot

world = base.world
client = base.client


async def request_booking(client, world, days: int = 6) -> dict:
    response = await client.post(
        "/api/v1/public/appointments",
        params={"organization": world.org.slug},
        json=booking_body(world, next_slot(days=days)),
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_client_withdraws_a_request(world, client) -> None:
    receipt = await request_booking(client, world)
    token = {"X-Booking-Token": receipt["status_token"]}
    status = (await client.get("/api/v1/public/bookings/status", headers=token)).json()
    assert status["can_cancel"] and not status["can_reschedule"]
    cancelled = await client.post(
        "/api/v1/public/bookings/cancel", headers=token, json={"reason": "Exams that week"}
    )
    assert cancelled.json() == {"status": "cancelled"}
    status = (await client.get("/api/v1/public/bookings/status", headers=token)).json()
    assert status["status"] == "cancelled" and not status["can_cancel"]
    assert status["reason"] == "Cancelled by the client: Exams that week"


async def test_client_moves_a_confirmed_booking_to_a_free_time(world, client) -> None:
    receipt = await request_booking(client, world, days=7)
    token = {"X-Booking-Token": receipt["status_token"]}
    assert (await client.post(f"/api/v1/appointments/{receipt['id']}/confirm")).status_code == 200
    status = (await client.get("/api/v1/public/bookings/status", headers=token)).json()
    assert status["can_reschedule"]
    day = (date.today() + timedelta(days=8)).isoformat()
    slots = (
        await client.get(
            "/api/v1/public/bookings/available-slots",
            params={"start_date": day, "end_date": day},
            headers=token,
        )
    ).json()["slots"]
    assert slots
    moved = await client.post(
        "/api/v1/public/bookings/reschedule", headers=token, json={"starts_at": slots[0]}
    )
    assert moved.status_code == 200, moved.text
    async with world.sessions() as db:
        appointment = await db.scalar(select(Appointment).where(Appointment.id == receipt["id"]))
        assert appointment is not None
        assert appointment.starts_at == datetime.fromisoformat(slots[0])
        assert appointment.reschedule_reason == "Moved by the client"


async def test_no_online_changes_inside_the_notice_period(world, client) -> None:
    receipt = await request_booking(client, world, days=3)
    token = {"X-Booking-Token": receipt["status_token"]}
    settings = (await client.get("/api/v1/settings")).json()
    await client.put("/api/v1/settings", json={**settings, "client_change_notice_hours": 300})
    status = (await client.get("/api/v1/public/bookings/status", headers=token)).json()
    assert not status["can_cancel"] and status["change_notice_hours"] == 300
    refused = await client.post("/api/v1/public/bookings/cancel", headers=token, json={})
    assert refused.status_code == 409
    await client.put("/api/v1/settings", json={**settings, "client_change_notice_hours": 24})
