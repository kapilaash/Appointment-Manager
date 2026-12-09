"""Data rights: consent on public bookings, clients deleting their own details, and export.

Runs against PostgreSQL (skipped without TEST_DATABASE_URL).
"""

import io
import zipfile
from uuid import uuid4

from sqlalchemy import select

from app.scheduling.models import Appointment, Student
from tests import test_booking_requests as base
from tests.test_booking_requests import booking_body, next_slot

# The same people, coach and organisation as the booking-request tests.
world = base.world
client = base.client


async def post_booking(client, world, **overrides) -> dict:
    body = {**booking_body(world, next_slot(days=5)), **overrides}
    return await client.post(
        "/api/v1/public/appointments",
        params={"organization": world.org.slug},
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )


async def test_public_bookings_need_privacy_consent(world, client) -> None:
    refused = await post_booking(client, world, privacy_consent=False)
    assert refused.status_code == 422 and "privacy notice" in refused.json()["detail"]
    booked = await post_booking(client, world)
    assert booked.status_code == 201
    async with world.sessions() as db:
        appointment = await db.get(Appointment, booked.json()["id"])
        student = await db.get(Student, appointment.student_id)
        assert student is not None and student.privacy_consent_at is not None


async def test_clients_delete_their_own_details_once_nothing_is_upcoming(world, client) -> None:
    receipt = (await post_booking(client, world)).json()
    token = {"X-Booking-Token": receipt["status_token"]}
    # A request still holding a time must be dealt with first.
    waiting = await client.post("/api/v1/public/bookings/erase", headers=token)
    assert waiting.status_code == 409
    declined = await client.post(
        f"/api/v1/appointments/{receipt['id']}/decline", json={"reason": "Fully booked"}
    )
    assert declined.status_code == 200, declined.text
    erased = await client.post("/api/v1/public/bookings/erase", headers=token)
    assert erased.json() == {"status": "deleted"}
    # The status link no longer works, and the booking keeps no personal details.
    assert (await client.get("/api/v1/public/bookings/status", headers=token)).status_code == 404
    async with world.sessions() as db:
        appointment = await db.scalar(select(Appointment).where(Appointment.id == receipt["id"]))
        assert appointment is not None
        assert appointment.student_id is None and appointment.custom_answers == []
        assert appointment.decline_reason is None


async def test_admins_export_their_organisations_data(world, client) -> None:
    sneaky = booking_body(world, next_slot(days=6))
    sneaky["student"]["name"] = "=HYPERLINK(evil)"
    await client.post(
        "/api/v1/public/appointments",
        params={"organization": world.org.slug},
        json=sneaky,
        headers={"Idempotency-Key": str(uuid4())},
    )
    response = await client.get("/api/v1/organization/export")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert set(archive.namelist()) == {
        "README.txt",
        "organisation.json",
        "team.csv",
        "clients.csv",
        "bookings.csv",
        "fields.json",
    }
    clients_csv = archive.read("clients.csv").decode("utf-8-sig")
    assert "'=HYPERLINK(evil)" in clients_csv
    assert world.admin.email in archive.read("team.csv").decode("utf-8-sig")
    # Never anyone's password or sign-in secrets.
    everything = b"".join(archive.read(name) for name in archive.namelist())
    assert b"password" not in everything.lower()
