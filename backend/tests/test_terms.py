"""Each organisation's own words for staff, clients and bookings.

Word helpers run anywhere; API tests need PostgreSQL (skipped without TEST_DATABASE_URL).
"""

from collections.abc import AsyncIterator
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.main import app
from app.notifications import booking_texts as texts
from app.organizations.terms import Terms, capitalised, lower, with_article
from app.scheduling import routes
from tests.tenancy import act_as_member, add_member, in_organization, make_organization, make_user
from tests.test_booking_requests import AllowAll


def test_word_helpers() -> None:
    assert lower("Demo class") == "demo class"
    assert lower("DJ") == "DJ"
    assert with_article("Employee") == "an employee"
    assert with_article("Coach") == "a coach"
    assert capitalised(with_article("Appointment")) == "An appointment"


def test_messages_use_the_organisations_words() -> None:
    facts = texts.BookingFacts(
        reference="TCA-ABC234",
        client_name="Asha Kumar",
        coach_name="Dr Rao",
        coach_time="Mon 10:00",
        client_time="Mon 10:00",
        organization="Sunrise Clinic",
        terms=Terms(staff="Doctor", client="Patient", session="Consultation"),
    )
    alert = texts.staff_alert(texts.REQUESTED, facts)
    assert alert is not None and alert.title == "New consultation request"
    subject, body = texts.client_email(texts.REQUESTED, facts, contact_phone="+911234567890") or (
        "",
        "",
    )
    assert subject == "We received your consultation request"
    assert "Doctor: Dr Rao" in body and "Sunrise Clinic will contact you" in body


@pytest.fixture
async def world(sessions: async_sessionmaker[AsyncSession], monkeypatch) -> AsyncIterator:
    monkeypatch.setattr(routes, "get_redis_client", lambda: AllowAll())
    async with sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db, name="Sunrise Clinic")
        admin = make_user("admin")
        db.add(admin)
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    act_as_member(sessions, SimpleNamespace(user=admin, org=org))
    yield SimpleNamespace(org=org)
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


async def test_admins_choose_their_words(world, client) -> None:
    changed = await client.patch(
        "/api/v1/organization",
        json={
            "staff_term": "  doctor ",
            "staff_term_plural": "Doctors",
            "client_term": "Patient",
            "client_term_plural": "Patients",
            "session_term": "Consultation",
            "session_term_plural": "Consultations",
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["terms"]["staff"] == "Doctor"
    me = (await client.get("/api/v1/auth/me")).json()
    assert me["organization"]["terms"]["client_plural"] == "Patients"
    public = await client.get(
        "/api/v1/public/booking-settings", params={"organization": world.org.slug}
    )
    assert public.json()["organization"]["terms"]["session"] == "Consultation"
    bad = await client.patch("/api/v1/organization", json={"staff_term": "<b>x</b>"})
    assert bad.status_code == 422


async def test_getting_started_checklist_tracks_first_steps(world, client) -> None:
    before = (await client.get("/api/v1/organization/getting-started")).json()
    assert before == {
        "staff_added": False,
        "hours_set": False,
        "words_chosen": False,
        "fields_set_up": False,
        "notifications_on": False,
        "first_booking": False,
    }
    await client.patch("/api/v1/organization", json={"staff_term": "Teacher"})
    await client.post("/api/v1/custom-fields/templates/school")
    after = (await client.get("/api/v1/organization/getting-started")).json()
    assert after["words_chosen"] and after["fields_set_up"]
