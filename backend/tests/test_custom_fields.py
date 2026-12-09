"""Fields & matching: organisation-defined fields, coach skills, and booking only coaches who fit.

Logic tests run anywhere; API tests need PostgreSQL (skipped without TEST_DATABASE_URL).
"""

from collections.abc import AsyncIterator
from datetime import time
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.custom_fields import logic
from app.main import app
from app.scheduling import routes
from app.scheduling.models import Appointment, AvailabilityRule
from app.users.models import Instructor
from tests.tenancy import (
    act_as_member,
    add_member,
    in_organization,
    make_organization,
    make_user,
    org_sessions,
)
from tests.test_booking_requests import AllowAll, booking_body, new_phone, next_slot

# --- Pure rules


def field(**overrides) -> SimpleNamespace:
    base = {
        "id": uuid4(),
        "key": "f",
        "label": "Field",
        "field_type": "text",
        "options": [],
        "min_value": None,
        "max_value": None,
        "match_rule": "none",
        "client_required": False,
        "coach_required": False,
    }
    return SimpleNamespace(**(base | overrides))


LEVELS = [
    {"id": "b", "label": "Beginner"},
    {"id": "i", "label": "Intermediate"},
    {"id": "a", "label": "Advanced", "archived": False},
    {"id": "old", "label": "Expert", "archived": True},
]


def test_answers_are_checked_and_normalised() -> None:
    rating = field(label="Rating", field_type="number", min_value=0, max_value=3000)
    assert logic.clean_plain(rating, "1650") == 1650
    with pytest.raises(logic.AnswerError, match="highest allowed is 3000"):
        logic.clean_plain(rating, 3200)
    with pytest.raises(logic.AnswerError, match="enter a number"):
        logic.clean_plain(rating, True)
    level = field(label="Level", field_type="choice", options=LEVELS)
    assert logic.clean_plain(level, "i") == "i"
    with pytest.raises(logic.AnswerError, match="choose from the list"):
        logic.clean_plain(level, "old")  # archived choices can't be picked any more
    assert logic.display(level, "old") == "Expert"  # but old answers still read correctly
    notes = field(label="Notes", field_type="text")
    assert logic.clean_plain(notes, "  hi  ") == "hi"
    assert logic.clean_plain(notes, "   ") is None
    when = field(field_type="date")
    assert logic.clean_plain(when, "2026-12-08") == "2026-12-08"
    with pytest.raises(logic.AnswerError):
        logic.clean_plain(when, "08/12/2026")


def test_required_answers_and_unknown_questions() -> None:
    level = field(label="Level", field_type="choice", options=LEVELS, client_required=True)
    with pytest.raises(logic.AnswerError, match="required"):
        logic.clean_answers([level], {}, coach=False, enforce_required=True)
    assert logic.clean_answers([level], {}, coach=False, enforce_required=False) == {}
    with pytest.raises(logic.AnswerError, match="no longer exist"):
        logic.clean_answers([level], {str(uuid4()): "x"}, coach=False, enforce_required=False)


def test_matching_rules() -> None:
    rating = field(label="Rating", field_type="number", match_rule="range")
    limit = field(label="Grade", field_type="number", match_rule="at_most")
    level = field(label="Level", field_type="choice", options=LEVELS, match_rule="includes")
    language = field(
        label="Languages",
        field_type="multi_choice",
        options=[{"id": "en", "label": "English"}, {"id": "ta", "label": "Tamil"}],
        match_rule="overlaps",
    )
    fields = [rating, limit, level, language]
    coach = {
        str(rating.id): logic.clean_coach_value(rating, {"min": None, "max": 1800}),
        str(limit.id): 8,
        str(level.id): ["b", "i"],
        str(language.id): ["ta"],
    }
    fits = {
        str(rating.id): 1650,
        str(limit.id): 8,
        str(level.id): "i",
        str(language.id): ["en", "ta"],
    }
    assert logic.mismatches(fields, coach, fits) == []
    too_strong = {**fits, str(rating.id): 1900, str(level.id): "a", str(language.id): ["en"]}
    reasons = {
        problem.label: problem.reason for problem in logic.mismatches(fields, coach, too_strong)
    }
    assert reasons == {
        "Rating": "1900 is above this coach's range (up to 1800)",
        "Level": "doesn't offer Advanced",
        "Languages": "doesn't offer English",
    }
    # Questions the client skipped, and skills the coach hasn't filled in, don't restrict.
    assert logic.mismatches(fields, {}, too_strong) == []
    assert logic.mismatches(fields, coach, {}) == []
    assert logic.unfilled(fields, {str(rating.id): {"min": 0, "max": 1}}) == [
        "Grade",
        "Level",
        "Languages",
    ]
    with pytest.raises(logic.AnswerError, match="must not be more"):
        logic.clean_coach_value(rating, {"min": 2000, "max": 1000})


# --- Through the API


@pytest.fixture
async def world(sessions: async_sessionmaker[AsyncSession], monkeypatch) -> AsyncIterator:
    monkeypatch.setattr(routes, "get_redis_client", lambda: AllowAll())
    async with sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db, name="Chess Org")
        other = await make_organization(db, name="Other Org")
        admin, asha_user, ravi_user, other_admin = (
            make_user(label) for label in ("admin", "asha", "ravi", "other")
        )
        db.add_all([admin, asha_user, ravi_user, other_admin])
        await db.flush()
        await add_member(db, org, admin, "admin")
        await add_member(db, org, asha_user, "coach")
        await add_member(db, org, ravi_user, "coach")
        await add_member(db, other, other_admin, "admin")
        await db.commit()
        await in_organization(db, org.id)
        coaches = []
        for user, name in ((asha_user, "Coach Asha"), (ravi_user, "Coach Ravi")):
            coach = Instructor(user_id=user.id, display_name=name, timezone="Asia/Kolkata")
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
            coaches.append(coach)
        await db.commit()
    acting = SimpleNamespace(user=admin, org=org)
    act_as_member(sessions, acting)
    yield SimpleNamespace(
        org=org,
        other=other,
        admin=admin,
        other_admin=other_admin,
        asha=coaches[0],
        ravi=coaches[1],
        asha_user=asha_user,
        acting=acting,
        sessions=org_sessions(sessions, org.id),
    )
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


async def chess_fields(client) -> dict[str, dict]:
    response = await client.post("/api/v1/custom-fields/templates/chess")
    assert response.status_code == 200, response.text
    return {item["key"]: item for item in response.json()["fields"] if not item["archived"]}


def option(fields: dict, key: str, label: str) -> str:
    return next(item["id"] for item in fields[key]["options"] if item["label"] == label)


async def test_admin_builds_fields_and_they_stay_in_the_organisation(world, client) -> None:
    fields = await chess_fields(client)
    assert set(fields) == {"fide_rating", "level", "language"}
    assert fields["fide_rating"]["match_rule"] == "range"
    # Applying the template again adds nothing twice.
    again = (await client.post("/api/v1/custom-fields/templates/chess")).json()
    assert (again["added"], again["restored"]) == (0, 0)
    # ...but brings back a template field that was archived.
    await client.post(f"/api/v1/custom-fields/{fields['language']['id']}/archive")
    again = (await client.post("/api/v1/custom-fields/templates/chess")).json()
    assert (again["added"], again["restored"]) == (0, 1)

    made = await client.post(
        "/api/v1/custom-fields",
        json={"label": "Parent's name", "field_type": "text", "ask_clients": True},
    )
    assert made.status_code == 201 and made.json()["key"] == "parent_s_name"
    bad = await client.post(
        "/api/v1/custom-fields",
        json={"label": "Rating", "field_type": "text", "match_rule": "range"},
    )
    assert bad.status_code == 422
    # Type and matching rule can't change once created.
    frozen = await client.patch(
        f"/api/v1/custom-fields/{fields['level']['id']}", json={"field_type": "text"}
    )
    assert frozen.status_code == 422
    # Renaming a choice keeps its id; leaving one out archives it.
    level = fields["level"]
    renamed = [
        {**item, "label": "Starter" if item["label"] == "Beginner" else item["label"]}
        for item in level["options"]
        if item["label"] != "Tournament player"
    ]
    updated = (
        await client.patch(f"/api/v1/custom-fields/{level['id']}", json={"options": renamed})
    ).json()
    by_id = {item["id"]: item for item in updated["options"]}
    assert by_id[option(fields, "level", "Beginner")]["label"] == "Starter"
    assert by_id[option(fields, "level", "Tournament player")]["archived"] is True

    # Nobody has answered it yet, so it can be deleted outright.
    assert made.json()["in_use"] is False
    assert (await client.delete(f"/api/v1/custom-fields/{made.json()['id']}")).status_code == 204
    archived = await client.post(f"/api/v1/custom-fields/{fields['language']['id']}/archive")
    assert archived.json()["archived"] is True
    assert len((await client.get("/api/v1/custom-fields")).json()) == 2

    world.acting.user, world.acting.org = world.other_admin, world.other
    assert (await client.get("/api/v1/custom-fields?include_archived=true")).json() == []
    assert (await client.patch(f"/api/v1/custom-fields/{level['id']}", json={})).status_code == 404


async def test_coaches_edit_only_their_own_editable_skills(world, client) -> None:
    fields = await chess_fields(client)
    rating, level = fields["fide_rating"]["id"], fields["level"]["id"]
    await client.patch(f"/api/v1/custom-fields/{level}", json={"coach_editable": True})
    admin_set = await client.put(
        f"/api/v1/instructors/{world.asha.id}/custom-values",
        json={"values": {rating: {"min": 0, "max": 1800}}},
    )
    assert admin_set.status_code == 200
    assert admin_set.json()["display"][rating] == "0 to 1800"
    # A coach has answered it now: it can only be archived.
    refused = await client.delete(f"/api/v1/custom-fields/{rating}")
    assert refused.status_code == 409 and "Archive it instead" in refused.json()["detail"]

    world.acting.user = world.asha_user
    mine = (await client.get(f"/api/v1/instructors/{world.asha.id}/custom-values")).json()
    assert mine["editable"] == [level]
    beginner = option(fields, "level", "Beginner")
    saved = await client.put(
        f"/api/v1/instructors/{world.asha.id}/custom-values",
        json={"values": {level: [beginner], rating: {"min": 0, "max": 2800}}},
    )
    assert saved.status_code == 200
    # The admin-only rating range is untouched.
    assert saved.json()["values"][rating] == {"min": 0, "max": 1800}
    assert saved.json()["values"][level] == [beginner]
    other_coach = await client.get(f"/api/v1/instructors/{world.ravi.id}/custom-values")
    assert other_coach.status_code == 403
    assert (await client.post("/api/v1/custom-fields", json={})).status_code in (403, 422)


async def test_booking_offers_only_matching_coaches_unless_an_admin_overrides(
    world, client
) -> None:
    fields = await chess_fields(client)
    rating, level = fields["fide_rating"]["id"], fields["level"]["id"]
    intermediate = option(fields, "level", "Intermediate")
    for coach, top, levels in (
        (world.asha, 1800, ["Beginner", "Intermediate"]),
        (world.ravi, 1200, ["Beginner"]),
    ):
        response = await client.put(
            f"/api/v1/instructors/{coach.id}/custom-values",
            json={
                "values": {
                    rating: {"min": None, "max": top},
                    level: [option(fields, "level", name) for name in levels],
                }
            },
        )
        assert response.status_code == 200, response.text
    answers = {rating: 1650, level: intermediate}

    form = (
        await client.get("/api/v1/public/booking-form", params={"organization": world.org.slug})
    ).json()
    assert [item["label"] for item in form["fields"]] == ["FIDE rating", "Level", "Languages"]
    assert "coach_editable" not in form["fields"][0]
    public = await client.post(
        "/api/v1/public/instructors/matching",
        params={"organization": world.org.slug},
        json={"answers": answers},
    )
    assert [coach["display_name"] for coach in public.json()] == ["Coach Asha"]
    staff = (await client.post("/api/v1/instructors/matching", json={"answers": answers})).json()
    ravi = next(item for item in staff["coaches"] if item["display_name"] == "Coach Ravi")
    assert not ravi["matches"] and {item["label"] for item in ravi["mismatches"]} == {
        "FIDE rating",
        "Level",
    }

    def body(coach, **extra) -> dict:
        data = booking_body(SimpleNamespace(coach=coach), next_slot(days=4), phone=new_phone())
        return {**data, "answers": answers, **extra}

    async def post(path: str, data: dict) -> httpx.Response:
        return await client.post(
            path,
            params={"organization": world.org.slug},
            json=data,
            headers={"Idempotency-Key": str(uuid4())},
        )

    # Clients: only coaches who fit, and required questions must be answered.
    assert (await post("/api/v1/public/appointments", body(world.ravi))).status_code == 409
    missing = body(world.asha)
    missing["answers"] = {rating: 1650}
    assert (await post("/api/v1/public/appointments", missing)).status_code == 422
    sneaky = body(world.ravi, override_reason="please")
    assert (await post("/api/v1/public/appointments", sneaky)).status_code == 422
    good = await post("/api/v1/public/appointments", body(world.asha))
    assert good.status_code == 201, good.text

    # Admins: a mismatch needs a reason, which is recorded on the booking.
    refused = await post("/api/v1/appointments", body(world.ravi))
    assert refused.status_code == 409 and "Add a reason" in refused.json()["detail"]
    booked = await post(
        "/api/v1/appointments", body(world.ravi, override_reason="Ravi knows this student")
    )
    assert booked.status_code == 201, booked.text
    result = booked.json()
    assert result["match_override"]["reason"] == "Ravi knows this student"
    assert {item["label"] for item in result["match_override"]["mismatches"]} == {
        "FIDE rating",
        "Level",
    }
    assert [(item["label"], item["display"]) for item in result["custom_answers"]] == [
        ("FIDE rating", "1650"),
        ("Level", "Intermediate"),
    ]
    async with world.sessions() as db:
        stored = await db.scalar(select(Appointment).where(Appointment.id == result["id"]))
        assert stored is not None and stored.custom_answers[1]["value"] == intermediate


async def test_new_coaches_answer_sign_up_questions(world, client) -> None:
    from fastapi import HTTPException

    from app.organizations.service import join_organization

    made = await client.post(
        "/api/v1/custom-fields",
        json={
            "label": "Years of coaching",
            "field_type": "number",
            "ask_coaches": True,
            "coach_editable": True,
            "coach_required": True,
            "ask_on_signup": True,
            "min_value": 0,
        },
    )
    assert made.status_code == 201, made.text
    field_id = made.json()["id"]
    async with world.sessions() as db:
        await in_organization(db, None)
        newcomer = make_user("newcomer")
        db.add(newcomer)
        await db.flush()
        with pytest.raises(HTTPException) as missing:
            await join_organization(
                db, user=newcomer, organization=world.org, role="coach", skills={}
            )
        assert missing.value.status_code == 422
        await db.rollback()
    async with world.sessions() as db:
        await in_organization(db, None)
        newcomer = make_user("newcomer")
        db.add(newcomer)
        await db.flush()
        await join_organization(
            db, user=newcomer, organization=world.org, role="coach", skills={field_id: "6"}
        )
        await db.commit()
        profile = await db.scalar(select(Instructor).where(Instructor.user_id == newcomer.id))
        assert profile is not None and profile.custom_values == {field_id: 6}
