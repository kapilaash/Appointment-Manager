"""Premium upgrades with Razorpay: signatures, webhooks (once each), downgrades and fallbacks."""

import hashlib
import hmac
import json
from collections.abc import AsyncIterator
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.billing import razorpay
from app.core.config import settings
from app.main import app
from app.organizations.models import Organization, Plan, PlatformAuditEvent
from app.scheduling.models import OutboxEvent
from tests.tenancy import act_as_member, add_member, in_organization, make_organization, make_user

KEY_SECRET = "test_key_secret"
WEBHOOK_SECRET = "test_webhook_secret"


@pytest.fixture
async def world(sessions: async_sessionmaker[AsyncSession]) -> AsyncIterator:
    async with sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db)
        premium = await db.scalar(select(Plan).where(Plan.code == "premium"))
        if premium is None:
            premium = Plan(
                code="premium", name="Premium", price_minor=49900, max_admins=5, max_coaches=50
            )
            db.add(premium)
        premium.razorpay_plan_id = "plan_test_123"
        admin = make_user("admin")
        db.add(admin)
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    act_as_member(sessions, SimpleNamespace(user=admin, org=org))
    yield SimpleNamespace(org=org, admin=admin, sessions=sessions)
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


@pytest.fixture
def keys(monkeypatch) -> list[dict]:
    monkeypatch.setattr(settings, "RAZORPAY_KEY_ID", "rzp_test_abc")
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", KEY_SECRET)
    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", WEBHOOK_SECRET)
    created: list[dict] = []

    async def fake_create(**kwargs) -> dict:
        created.append(kwargs)
        return {"id": f"sub_{len(created)}", "status": "created"}

    monkeypatch.setattr(razorpay, "create_subscription", fake_create)
    return created


async def current_plan(world) -> str:
    async with world.sessions() as db:
        await in_organization(db, None)
        organization = await db.get(Organization, world.org.id)
        return organization.plan.code


def sign(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


async def test_without_razorpay_keys_admins_can_ask_the_owner(world, client) -> None:
    refused = await client.post(
        "/api/v1/organization/billing/subscribe", json={"plan_code": "premium"}
    )
    assert refused.status_code == 503
    asked = await client.post(
        "/api/v1/organization/billing/upgrade-request",
        json={"plan_code": "premium", "note": "Please"},
    )
    assert asked.status_code == 202
    async with world.sessions() as db:
        await in_organization(db, None)
        event = await db.scalar(
            select(OutboxEvent).where(OutboxEvent.event_type == "platform.upgrade_requested")
        )
        assert event is not None and event.organization_id is None


async def test_checkout_payment_is_trusted_only_with_a_valid_signature(world, client, keys) -> None:
    started = (
        await client.post("/api/v1/organization/billing/subscribe", json={"plan_code": "premium"})
    ).json()
    assert started["key_id"] == "rzp_test_abc" and started["subscription_id"] == "sub_1"
    assert keys[0]["organization_id"] == str(world.org.id)

    forged = await client.post(
        "/api/v1/organization/billing/verify",
        json={
            "razorpay_payment_id": "pay_1",
            "razorpay_subscription_id": "sub_1",
            "razorpay_signature": "0" * 64,
        },
    )
    assert forged.status_code == 400
    assert await current_plan(world) == "free"

    good = await client.post(
        "/api/v1/organization/billing/verify",
        json={
            "razorpay_payment_id": "pay_1",
            "razorpay_subscription_id": "sub_1",
            "razorpay_signature": sign(KEY_SECRET, b"pay_1|sub_1"),
        },
    )
    assert good.status_code == 200 and good.json()["plan"] == "Premium"
    assert await current_plan(world) == "premium"


async def test_webhooks_are_verified_applied_once_and_downgrade_when_payments_stop(
    world, client, keys
) -> None:
    def event(name: str, status: str, event_id: str) -> tuple[bytes, dict]:
        body = json.dumps(
            {
                "event": name,
                "created_at": 1,
                "payload": {
                    "subscription": {
                        "entity": {
                            "id": "sub_hook",
                            "status": status,
                            "plan_id": "plan_test_123",
                            "current_end": 1893456000,
                            "notes": {"organization_id": str(world.org.id), "plan_code": "premium"},
                        }
                    }
                },
            }
        ).encode()
        return body, {
            "X-Razorpay-Signature": sign(WEBHOOK_SECRET, body),
            "X-Razorpay-Event-Id": event_id,
        }

    body, headers = event("subscription.activated", "active", "evt_1")
    bad = await client.post(
        "/api/v1/billing/razorpay/webhook",
        content=body,
        headers={**headers, "X-Razorpay-Signature": "f" * 64},
    )
    assert bad.status_code == 400
    assert (
        await client.post("/api/v1/billing/razorpay/webhook", content=body, headers=headers)
    ).json() == {"status": "ok"}
    assert await current_plan(world) == "premium"
    again = await client.post("/api/v1/billing/razorpay/webhook", content=body, headers=headers)
    assert again.json() == {"status": "duplicate"}

    body, headers = event("subscription.halted", "halted", "evt_2")
    await client.post("/api/v1/billing/razorpay/webhook", content=body, headers=headers)
    assert await current_plan(world) == "free"

    async with world.sessions() as db:
        await in_organization(db, None)
        actions = (
            await db.scalars(
                select(PlatformAuditEvent.action).where(
                    PlatformAuditEvent.organization_id == world.org.id
                )
            )
        ).all()
    assert "billing.subscription.activated" in actions and "billing.subscription.halted" in actions
