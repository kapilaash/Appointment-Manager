"""Attendance after a booking: attended or no-show, correctable, and per-person numbers.

Runs against PostgreSQL (skipped without TEST_DATABASE_URL).
"""

from datetime import UTC, datetime, timedelta

from tests import test_booking_requests as base
from tests.test_reminders import make_booking

world = base.world
client = base.client


async def test_staff_mark_attendance_after_the_booking(world, client) -> None:
    now = datetime.now(UTC).replace(microsecond=0)
    past = await make_booking(world, now - timedelta(days=2), created=now - timedelta(days=5))
    upcoming = await make_booking(world, now + timedelta(days=9), created=now)

    early = await client.post(
        f"/api/v1/appointments/{upcoming}/attendance", json={"attended": False}
    )
    assert early.status_code == 409  # not over yet
    missed = await client.post(f"/api/v1/appointments/{past}/attendance", json={"attended": False})
    assert missed.json() == {"status": "no_show"}
    # A mistake can be corrected.
    came = await client.post(f"/api/v1/appointments/{past}/attendance", json={"attended": True})
    assert came.json() == {"status": "completed"}

    other = await make_booking(world, now - timedelta(days=3), created=now - timedelta(days=6))
    await client.post(f"/api/v1/appointments/{other}/attendance", json={"attended": False})
    numbers = (await client.get("/api/v1/team-numbers", params={"days": 30})).json()
    person = next(item for item in numbers["people"] if item["name"] == "Coach Asha")
    assert person["attended"] >= 1 and person["no_show"] >= 1
