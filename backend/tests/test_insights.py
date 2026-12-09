"""Owner Insights: activity is counted exactly once, and only the platform owner can read it.

Runs against PostgreSQL. Skipped without TEST_DATABASE_URL.
"""

from collections.abc import AsyncIterator
from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import settings
from app.insights import activity
from app.insights.models import ActivityCount
from app.main import app
from app.scheduling.models import OutboxEvent
from app.workers import main as worker
from tests.tenancy import act_as_member, add_member, in_organization, make_organization, make_user


async def counts(db: AsyncSession, metric: str, organization_id=None) -> int:
    rows = (
        await db.scalars(
            select(ActivityCount.count).where(
                ActivityCount.metric == metric,
                ActivityCount.organization_id.is_(None)
                if organization_id is None
                else ActivityCount.organization_id == organization_id,
            )
        )
    ).all()
    return sum(rows)


@pytest.fixture
async def world(sessions: async_sessionmaker[AsyncSession]) -> AsyncIterator[SimpleNamespace]:
    async with sessions() as db:
        await in_organization(db, None)
        await db.execute(ActivityCount.__table__.delete())
        org = await make_organization(db, name="=HYPERLINK(evil)")
        other = await make_organization(db)
        owner = make_user("owner", is_platform_owner=True)
        admin = make_user("admin")
        db.add_all([owner, admin])
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    yield SimpleNamespace(org=org, other=other, owner=owner, admin=admin)
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


async def test_counts_add_up_per_day_and_organisation(sessions, world) -> None:
    async with sessions() as db:
        await activity.record_activity(db, activity.EMAIL_SENT, world.org.id)
        await activity.record_activity(db, activity.EMAIL_SENT, world.org.id, 2)
        # Account-level activity (no organisation) also adds up in one row.
        await activity.record_activity(db, activity.EMAIL_SENT, None)
        await activity.record_activity(db, activity.EMAIL_SENT, None)
        await db.commit()
        assert await counts(db, activity.EMAIL_SENT, world.org.id) == 3
        assert await counts(db, activity.EMAIL_SENT) == 2
        rows = (
            await db.scalars(select(ActivityCount).where(ActivityCount.organization_id.is_(None)))
        ).all()
        assert len(rows) == 1


async def test_worker_counts_each_booking_event_once(sessions, world, monkeypatch) -> None:
    monkeypatch.setattr(worker, "AsyncSessionLocal", sessions)
    attempts: list[str] = []

    async def flaky_delivery(db, *, event_key, **_kwargs) -> None:
        attempts.append(event_key)
        if len(attempts) == 1:
            raise ConnectionError("mail server down")

    monkeypatch.setattr(worker, "_deliver_booking_event", flaky_delivery)
    async with sessions() as db:
        await in_organization(db, world.org.id)
        db.add(
            OutboxEvent(
                event_type=activity.BOOKING_CANCELLED,
                aggregate_id=uuid4(),
                payload={},
                processing_status="pending",
                attempt_count=0,
            )
        )
        await db.commit()

    await worker._process_outbox({})  # first attempt fails, is retried later
    await worker._process_outbox({})  # second attempt succeeds
    await worker._process_outbox({})  # nothing left
    assert len(attempts) == 2
    async with sessions() as db:
        await in_organization(db, None)
        assert await counts(db, activity.BOOKING_CANCELLED, world.org.id) == 1
        assert await counts(db, activity.BOOKING_CANCELLED, world.other.id) == 0


async def test_sent_email_counted_once_for_its_organisation(sessions, world, monkeypatch) -> None:
    sent: list[str] = []

    async def capture(message) -> None:
        sent.append(message["To"])

    monkeypatch.setattr(worker, "send_message", capture)
    monkeypatch.setattr(settings, "EMAIL_ENABLED", True)
    async with sessions() as db:
        await in_organization(db, world.org.id)
        key = str(uuid4())
        for _ in range(2):  # a retried job must not send or count twice
            await worker._send_once(
                db,
                address="parent@example.test",
                subject="Booked",
                body="See you",
                event_key=key,
                event_type="account.password_changed",
                user_id=world.admin.id,
            )
    assert sent == ["parent@example.test"]
    async with sessions() as db:
        await in_organization(db, None)
        assert await counts(db, activity.EMAIL_SENT, world.org.id) == 1


async def test_owner_sees_insights_and_admins_do_not(sessions, world, client) -> None:
    today = activity.platform_today()
    async with sessions() as db:
        await in_organization(db, None)
        await activity.record_activity(db, activity.BOOKING_REQUESTED, world.org.id, 4)
        await activity.record_activity(db, activity.BOOKING_CREATED, world.org.id, 1)
        await activity.record_activity(db, activity.BOOKING_CANCELLED, world.org.id, 2)
        # 40 days ago: outside the 30-day period, inside the previous one.
        await activity.record_activity(
            db, activity.BOOKING_CANCELLED, world.org.id, 3, day=today - timedelta(days=40)
        )
        await activity.record_activity(db, activity.EMAIL_SENT, world.other.id, 7)
        await db.commit()

    act_as_member(sessions, SimpleNamespace(user=world.admin, org=world.org))
    for path in ("", "/organizations", "/organizations.csv", f"/organizations/{world.org.id}"):
        assert (await client.get(f"/api/v1/platform/insights{path}")).status_code == 403

    act_as_member(sessions, SimpleNamespace(user=world.owner, org=None))
    body = (await client.get("/api/v1/platform/insights?days=30")).json()
    cancelled = body["metrics"][activity.BOOKING_CANCELLED]
    assert cancelled == {"current": 2, "previous": 3, "all_time": 5}
    assert body["metrics"][activity.EMAIL_SENT]["current"] == 7
    assert body["email"]["today"] == 7
    assert body["people"]["admins"] >= 1
    assert len(body["series"]["points"]) == 30
    assert body["series"]["points"][-1]["bookings_made"] == 5
    assert (await client.get("/api/v1/platform/insights?days=12")).status_code == 422
    yearly = (await client.get("/api/v1/platform/insights?days=365")).json()
    assert yearly["series"]["granularity"] == "month"
    assert sum(point["cancelled"] for point in yearly["series"]["points"]) == 5

    rows = (await client.get("/api/v1/platform/insights/organizations?days=30")).json()
    mine = next(row for row in rows if row["id"] == str(world.org.id))
    assert mine["admins"] == 1 and mine["period"][activity.BOOKING_REQUESTED] == 4

    detail = (await client.get(f"/api/v1/platform/insights/organizations/{world.org.id}")).json()
    assert detail["metrics"][activity.EMAIL_SENT]["current"] == 0
    assert (
        await client.get(f"/api/v1/platform/insights/organizations/{uuid4()}")
    ).status_code == 404

    csv_response = await client.get("/api/v1/platform/insights/organizations.csv?days=30")
    assert csv_response.headers["content-type"].startswith("text/csv")
    assert "attachment" in csv_response.headers["content-disposition"]
    # A name that looks like a spreadsheet formula is neutralised.
    assert "'=HYPERLINK(evil)" in csv_response.text
    assert "\n=HYPERLINK" not in csv_response.text
