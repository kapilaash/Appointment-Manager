"""One organisation can never see or change another organisation's data.

Two organisations with the same kind of data; every check runs as organisation A's admin or
coach against organisation B's records, through the real routes and directly in PostgreSQL
(row-level security). Skipped without TEST_DATABASE_URL.
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.main import app
from app.notifications.models import Notification
from app.organizations.models import Membership
from app.scheduling import routes
from app.scheduling.models import (
    AcademySetting,
    Appointment,
    AvailabilityRule,
    ChangeRequest,
    Student,
)
from app.tenancy import bind_organization
from app.users.models import Instructor
from tests.tenancy import act_as_member, add_member, in_organization, make_organization, make_user


class AllowAll:
    async def eval(self, *_args: object) -> int:
        return 1


async def _populate(db: AsyncSession, label: str) -> SimpleNamespace:
    """An organisation with an admin, a coach (all-day hours), a student and a booking."""
    await in_organization(db, None)
    org = await make_organization(db, name=f"Org {label}")
    admin, coach_user = make_user(f"admin {label}"), make_user(f"coach {label}")
    db.add_all([admin, coach_user])
    await db.flush()
    await add_member(db, org, admin, "admin")
    await add_member(db, org, coach_user, "coach")
    await db.commit()
    await bind_organization(db, org.id)
    coach = Instructor(user_id=coach_user.id, display_name=f"Coach {label}", timezone="UTC")
    student = Student(name=f"Student {label}", email=f"{label}@example.test", timezone="UTC")
    db.add_all([coach, student])
    await db.flush()
    db.add_all(
        AvailabilityRule(
            instructor_id=coach.id,
            day_of_week=d,
            start_local_time=time(0),
            end_local_time=time(23, 59),
        )
        for d in range(7)
    )
    starts = datetime.combine(date.today() + timedelta(days=5), time(10), UTC)
    appointment = Appointment(
        instructor_id=coach.id,
        student_id=student.id,
        starts_at=starts,
        ends_at=starts + timedelta(hours=1),
        occupied_from=starts,
        occupied_until=starts + timedelta(hours=1),
        status="confirmed",
        idempotency_key=str(uuid4()),
    )
    db.add(appointment)
    db.add(AcademySetting(key="demo_duration_minutes", value="45" if label == "a" else "90"))
    await db.flush()
    db.add(
        ChangeRequest(
            instructor_id=coach.id,
            requested_by=coach_user.id,
            request_type="weekly_availability",
            payload={"rules": []},
            status="pending",
        )
    )
    db.add(
        Notification(
            user_id=admin.id, event_key=str(uuid4()), kind="x", title=f"Alert {label}", body="b"
        )
    )
    await db.commit()
    return SimpleNamespace(
        org=org,
        admin=admin,
        coach_user=coach_user,
        coach=coach,
        student=student,
        appointment=appointment,
    )


@pytest.fixture
async def orgs(sessions: async_sessionmaker[AsyncSession], monkeypatch) -> AsyncIterator:
    monkeypatch.setattr(routes, "get_redis_client", lambda: AllowAll())
    async with sessions() as db:
        a = await _populate(db, "a")
    async with sessions() as db:
        b = await _populate(db, "b")
    acting = SimpleNamespace(user=a.admin, org=a.org)
    act_as_member(sessions, acting)
    yield SimpleNamespace(a=a, b=b, acting=acting, sessions=sessions)
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


async def test_lists_only_show_the_admins_own_organisation(orgs, client) -> None:
    a, b = orgs.a, orgs.b
    appointments = (await client.get("/api/v1/appointments")).json()
    assert {item["id"] for item in appointments} == {str(a.appointment.id)}
    coaches = (await client.get("/api/v1/instructors")).json()
    assert [item["display_name"] for item in coaches] == ["Coach a"]
    students = (await client.get("/api/v1/students")).json()
    assert [item["name"] for item in students] == ["Student a"]
    team = (await client.get("/api/v1/admin/coaches")).json()
    assert {item["email"] for item in team} == {a.admin.email, a.coach_user.email}
    requests = (await client.get("/api/v1/change-requests")).json()["items"]
    assert [item["instructor_name"] for item in requests] == ["Coach a"]
    bell = (await client.get("/api/v1/notifications")).json()["items"]
    assert [item["title"] for item in bell] == ["Alert a"]
    settings = (await client.get("/api/v1/settings")).json()
    assert settings["demo_duration_minutes"] == 45
    dashboard = (await client.get("/api/v1/dashboard/summary")).json()
    assert dashboard["total_instructors"] == 1
    assert b.appointment.id != a.appointment.id


async def test_another_organisations_records_cannot_be_read_or_changed(orgs, client) -> None:
    b = orgs.b
    assert (await client.get(f"/api/v1/appointments/{b.appointment.id}")).status_code == 404
    cancel = await client.post(
        f"/api/v1/appointments/{b.appointment.id}/cancel", json={"reason": "Not mine to cancel"}
    )
    assert cancel.status_code == 404
    assert (
        await client.post(f"/api/v1/appointments/{b.appointment.id}/confirm")
    ).status_code == 404
    hours = await client.put(f"/api/v1/instructors/{b.coach.id}/availability", json={"rules": []})
    assert hours.status_code == 404
    assert (await client.get(f"/api/v1/instructors/{b.coach.id}/availability")).status_code == 404
    assert (await client.delete(f"/api/v1/students/{b.student.id}")).status_code == 404
    assert (
        await client.patch(
            f"/api/v1/admin/coaches/{b.coach_user.id}/active", json={"active": False}
        )
    ).status_code == 404
    assert (
        await client.post(f"/api/v1/admin/coaches/{b.coach_user.id}/password-reset")
    ).status_code == 404
    requests = (await orgs_requests(orgs)).all()
    for request in requests:
        if request.instructor_id == b.coach.id:
            response = await client.post(f"/api/v1/change-requests/{request.id}/approve", json={})
            assert response.status_code == 404

    async with orgs.sessions() as db:
        await in_organization(db, b.org.id)
        still = await db.get(Appointment, b.appointment.id)
        assert still is not None and still.status == "confirmed"
        member = await db.scalar(select(Membership).where(Membership.user_id == b.coach_user.id))
        assert member is not None and member.is_active


async def orgs_requests(orgs):
    async with orgs.sessions() as db:
        await in_organization(db, None)
        return await db.scalars(select(ChangeRequest))


async def test_public_booking_cannot_use_another_organisations_coach(orgs, client) -> None:
    a, b = orgs.a, orgs.b
    day = (date.today() + timedelta(days=6)).isoformat()
    slots = await client.get(
        f"/api/v1/public/instructors/{b.coach.id}/available-slots",
        params={"start_date": day, "end_date": day, "organization": a.org.slug},
    )
    assert slots.status_code == 404
    listed = (
        await client.get("/api/v1/public/instructors", params={"organization": b.org.slug})
    ).json()
    assert [item["display_name"] for item in listed] == ["Coach b"]
    starts = datetime.combine(date.today() + timedelta(days=6), time(9), UTC)
    booking = await client.post(
        "/api/v1/public/appointments",
        params={"organization": a.org.slug},
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "instructor_id": str(b.coach.id),
            "starts_at": starts.isoformat(),
            "duration_minutes": 60,
            "privacy_consent": True,
            "student": {
                "name": "X",
                "phone": "+442079460111",
                "country_code": "GB",
                "timezone": "UTC",
            },
        },
    )
    assert booking.status_code == 404


async def test_database_refuses_cross_organisation_access_even_without_the_app(orgs) -> None:
    a, b = orgs.a, orgs.b
    async with orgs.sessions() as db:
        # Not bound to any organisation: nothing is visible, nothing can be added.
        await bind_organization(db, None)
        assert (await db.scalars(select(Appointment))).all() == []
        db.add(Student(name="Ghost", email="ghost@example.test", timezone="UTC"))
        with pytest.raises(DBAPIError):  # refused by the security policy
            await db.commit()
        await db.rollback()

    async with orgs.sessions() as db:
        await bind_organization(db, a.org.id)
        rows = (await db.execute(text("SELECT organization_id FROM appointments"))).all()
        assert {row[0] for row in rows} == {a.org.id}
        # Writing a row tagged for organisation B from inside organisation A is refused.
        db.add(
            Student(organization_id=b.org.id, name="Sneaky", email="s@example.test", timezone="UTC")
        )
        with pytest.raises(DBAPIError):
            await db.commit()
        await db.rollback()

    async with orgs.sessions() as db:
        await bind_organization(db, a.org.id)
        moved = await db.execute(
            text("UPDATE appointments SET status = 'cancelled' WHERE id = :id"),
            {"id": b.appointment.id},
        )
        assert moved.rowcount == 0  # B's row is invisible, so nothing changes


async def test_a_person_in_two_organisations_sees_each_one_separately(orgs, client) -> None:
    a, b = orgs.a, orgs.b
    async with orgs.sessions() as db:
        await in_organization(db, None)
        await add_member(db, b.org, a.admin, "coach")
        await db.commit()

    me = (await client.get("/api/v1/auth/me")).json()
    assert {item["slug"] for item in me["organizations"]} == {a.org.slug, b.org.slug}
    assert me["organization"]["slug"] == a.org.slug and me["role"] == "admin"

    orgs.acting.org = b.org  # as after switching organisation
    assert (await client.get("/api/v1/admin/coaches")).status_code == 403  # only a coach in B
    appointments = (await client.get("/api/v1/appointments")).json()
    assert appointments == []  # a coach without a profile in B sees no bookings
    assert (await client.get(f"/api/v1/appointments/{a.appointment.id}")).status_code == 404


async def test_members_of_a_pending_or_suspended_organisation_are_kept_out(orgs, client) -> None:
    a = orgs.a
    async with orgs.sessions() as db:
        await in_organization(db, None)
        organization = await db.get(type(a.org), a.org.id)
        organization.status = "pending"
        await db.commit()
    response = await client.get("/api/v1/appointments")
    assert response.status_code == 403
    assert "waiting for approval" in response.json()["detail"]
    me = (await client.get("/api/v1/auth/me")).json()
    assert me["organization"]["status"] == "pending" and me["role"] is None
