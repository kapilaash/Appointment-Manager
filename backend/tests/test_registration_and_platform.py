"""Registering organisations, verifying email, Google sign-in, approval, seats and the owner console.

Runs the real routes against PostgreSQL and Redis (database 15); email sending and Google's
token endpoint are replaced by fakes. Skipped without TEST_DATABASE_URL.
"""

import base64
import json
import time
from collections.abc import AsyncIterator
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx
import pytest
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth import google, session_store
from app.auth.dependencies import get_authenticated_user
from app.core.config import settings
from app.db.session import get_db_session
from app.main import app
from app.notifications.models import Notification
from app.organizations import registration_routes
from app.organizations.models import Organization, OrganizationStatus, PlatformAuditEvent
from app.scheduling.models import OutboxEvent
from app.users.models import User
from app.workers import main as worker
from tests.tenancy import add_member, free_plan, in_organization, make_organization, make_user

STRONG = "Correct horse battery staple"


@pytest.fixture
async def platform(sessions: async_sessionmaker[AsyncSession], monkeypatch) -> AsyncIterator:
    """Real database sessions for every request; identity overrides are added per step."""
    sent: list[tuple[str, str, str]] = []

    async def capture(message) -> None:
        sent.append((message["To"], message["Subject"], message.get_content()))

    monkeypatch.setattr(registration_routes, "send_message", capture)
    monkeypatch.setattr(worker, "send_message", capture)
    monkeypatch.setattr(settings, "EMAIL_ENABLED", True)
    # Fresh rate-limit window for every test.
    monkeypatch.setattr(settings, "REGISTRATIONS_PER_IP_PER_HOUR", 1000)

    async def override_session() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            yield session

    app.dependency_overrides[get_db_session] = override_session
    # A Redis client for this test's event loop (sessions, codes, rate limits).
    session_store._redis_client = None
    await session_store.get_redis_client().flushdb()
    async with sessions() as db:
        await in_organization(db, None)
        await free_plan(db)
        owner = make_user("owner", is_platform_owner=True)
        db.add(owner)
        await db.commit()
    yield SimpleNamespace(sessions=sessions, sent=sent, owner=owner)
    app.dependency_overrides.clear()
    await session_store.close_redis_client()


def act_as(user: User, organization: Organization | None = None) -> None:
    async def identity(request: Request, db: AsyncSession = Depends(get_db_session)) -> User:
        found = await db.scalar(select(User).where(User.id == user.id))
        request.state.session_id = "test-session"
        request.state.session_org_id = str(organization.id) if organization else None
        return found

    app.dependency_overrides[get_authenticated_user] = identity


def as_anyone() -> None:
    app.dependency_overrides.pop(get_authenticated_user, None)


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http:
        yield http


def csrf(client: httpx.AsyncClient) -> dict[str, str]:
    return {"X-CSRF-Token": client.cookies.get("csrf_token", "")}


async def verified_ticket(platform, client, email: str) -> str:
    assert (await client.post("/api/v1/auth/email-codes", json={"email": email})).status_code == 202
    to, subject, _body = platform.sent[-1]
    assert to == email and subject.startswith(f"Your {settings.PRODUCT_NAME} code")
    code = subject.rsplit(" ", 1)[-1]
    wrong = "000000" if code != "000000" else "111111"
    bad = await client.post("/api/v1/auth/email-codes/verify", json={"email": email, "code": wrong})
    assert bad.status_code == 400
    good = await client.post("/api/v1/auth/email-codes/verify", json={"email": email, "code": code})
    assert good.status_code == 200
    return good.json()["ticket"]


def org_body(slug: str, name: str = "Bright Minds Tutoring") -> dict:
    return {
        "name": name,
        "slug": slug,
        "country_code": "IN",
        "timezone": "Asia/Kolkata",
        "contact_phone": "+91 98765 43210",
    }


async def register(platform, client, slug: str) -> dict:
    email = f"founder-{uuid4().hex[:8]}@example.com"
    ticket = await verified_ticket(platform, client, email)
    response = await client.post(
        "/api/v1/organizations/register",
        json={
            "ticket": ticket,
            "full_name": "Meera Iyer",
            "password": STRONG,
            "organization": org_body(slug),
            "accept_terms": True,
        },
    )
    assert response.status_code == 201, response.text
    return {**response.json(), "ticket": ticket}


async def deliver_outbox(platform) -> None:
    async with platform.sessions() as db:
        await in_organization(db, None)
        events = (
            await db.scalars(
                select(OutboxEvent).where(
                    OutboxEvent.event_type.like("platform.%")
                    | OutboxEvent.event_type.like("organization.%"),
                    OutboxEvent.processing_status == "pending",
                )
            )
        ).all()
        for event in events:
            await in_organization(db, None)
            await worker._deliver_platform_event(
                db,
                event_key=str(event.id),
                event_type=event.event_type,
                payload=dict(event.payload),
            )
            await in_organization(db, None)
            stored = await db.get(OutboxEvent, event.id)
            stored.processing_status = "processed"
            await db.commit()


async def test_register_with_an_emailed_code_then_wait_for_approval(platform, client) -> None:
    slug = f"bright-{uuid4().hex[:6]}"
    me = await register(platform, client, slug)
    assert me["organization"]["slug"] == slug
    assert me["organization"]["status"] == "pending" and me["role"] is None
    assert me["organizations"][0]["role"] == "admin"

    # Signed in, but kept out of organisation pages until approved.
    waiting = await client.get("/api/v1/appointments")
    assert waiting.status_code == 403 and "waiting for approval" in waiting.json()["detail"]

    # A verification ticket works once.
    again = await client.post(
        "/api/v1/organizations/register",
        json={
            "ticket": me["ticket"],
            "full_name": "X",
            "password": STRONG,
            "organization": org_body(f"x{slug}"),
            "accept_terms": True,
        },
    )
    assert again.status_code == 400

    # The platform owner hears about it.
    await deliver_outbox(platform)
    async with platform.sessions() as db:
        await in_organization(db, None)
        bell = (
            await db.scalars(select(Notification).where(Notification.user_id == platform.owner.id))
        ).all()
    assert [n.title for n in bell] == ["New organisation waiting for approval"]
    assert any(to == platform.owner.email for to, _, _ in platform.sent)


async def test_web_names_are_checked_and_suggested(platform, client) -> None:
    slug = f"taken-{uuid4().hex[:6]}"
    await register(platform, client, slug)
    check = (
        await client.get("/api/v1/public/organizations/slug-check", params={"slug": slug})
    ).json()
    assert check["available"] is False and check["suggestion"] == f"{slug}-2"
    reserved = (
        await client.get("/api/v1/public/organizations/slug-check", params={"slug": "admin"})
    ).json()
    assert reserved["available"] is False and "reserved" in reserved["problem"]
    from_name = (
        await client.get(
            "/api/v1/public/organizations/slug-check", params={"name": "Café Chess Club!"}
        )
    ).json()
    assert from_name["slug"] == "cafe-chess-club"


async def test_owner_approves_and_the_organisation_opens(platform, client) -> None:
    slug = f"approve-{uuid4().hex[:6]}"
    me = await register(platform, client, slug)
    org_id = me["organization"]["id"]

    act_as(platform.owner)
    pending = (
        await client.get("/api/v1/platform/organizations", params={"status": "pending"})
    ).json()
    assert slug in {item["slug"] for item in pending}
    approved = await client.post(f"/api/v1/platform/organizations/{org_id}/approve", json={})
    assert approved.status_code == 200 and approved.json()["status"] == "active"
    assert (
        await client.post(f"/api/v1/platform/organizations/{org_id}/approve", json={})
    ).status_code == 409

    async with platform.sessions() as db:
        await in_organization(db, None)
        actions = (
            await db.scalars(
                select(PlatformAuditEvent.action).where(
                    PlatformAuditEvent.organization_id == org_id
                )
            )
        ).all()
    assert {"organization.registered", "organization.approved"} <= set(actions)

    as_anyone()
    assert (await client.get("/api/v1/appointments")).status_code == 200  # the founder is in
    await deliver_outbox(platform)
    async with platform.sessions() as db:
        await in_organization(db, None)
        founder = await db.scalar(select(User).where(User.email == me["email"]))
        bell = (
            await db.scalars(select(Notification.title).where(Notification.user_id == founder.id))
        ).all()
    assert "Your organisation is approved" in bell


async def test_only_the_platform_owner_can_use_the_console(platform, client) -> None:
    async with platform.sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db)
        admin = make_user("admin")
        db.add(admin)
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    act_as(admin, org)
    assert (await client.get("/api/v1/platform/overview")).status_code == 403
    act_as(platform.owner)
    overview = (await client.get("/api/v1/platform/overview")).json()
    assert overview["organizations"]["active"] >= 1


async def test_free_plan_seats_requests_and_owner_approval(platform, client) -> None:
    async with platform.sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db)
        admin = make_user("admin")
        db.add(admin)
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    act_as(admin, org)

    # Free plan: one admin (taken), ten coaches.
    second_admin = await client.post(
        "/api/v1/admin/coaches/invitations", json={"email": "second@example.com", "role": "admin"}
    )
    assert (
        second_admin.status_code == 409 and "no free admin seats" in second_admin.json()["detail"]
    )
    for number in range(10):
        invited = await client.post(
            "/api/v1/admin/coaches/invitations", json={"email": f"coach{number}@example.com"}
        )
        assert invited.status_code == 201, invited.text
    eleventh = await client.post(
        "/api/v1/admin/coaches/invitations", json={"email": "coach10@example.com"}
    )
    assert eleventh.status_code == 409

    usage = (await client.get("/api/v1/organization")).json()["usage"]
    assert usage["admins_left"] == 0 and usage["coaches_left"] == 0
    request = await client.post(
        "/api/v1/organization/seat-requests",
        json={"extra_admins": 1, "extra_coaches": 5, "note": "Growing fast"},
    )
    assert request.status_code == 201
    duplicate = await client.post("/api/v1/organization/seat-requests", json={"extra_coaches": 1})
    assert duplicate.status_code == 409

    act_as(platform.owner)
    queue = (await client.get("/api/v1/platform/seat-requests")).json()
    mine = next(item for item in queue if item["organization"]["slug"] == org.slug)
    approved = await client.post(f"/api/v1/platform/seat-requests/{mine['id']}/approve", json={})
    assert approved.json()["status"] == "approved"

    act_as(admin, org)
    assert (
        await client.post(
            "/api/v1/admin/coaches/invitations",
            json={"email": "second@example.com", "role": "admin"},
        )
    ).status_code == 201
    assert (
        await client.post(
            "/api/v1/admin/coaches/invitations", json={"email": "coach10@example.com"}
        )
    ).status_code == 201


async def test_suspended_organisations_are_closed_and_can_be_deleted(platform, client) -> None:
    async with platform.sessions() as db:
        await in_organization(db, None)
        org = await make_organization(db)
        admin = make_user("admin")
        db.add(admin)
        await db.flush()
        await add_member(db, org, admin, "admin")
        await db.commit()
    act_as(platform.owner)
    assert (
        await client.request(
            "DELETE", f"/api/v1/platform/organizations/{org.id}", json={"confirm_slug": org.slug}
        )
    ).status_code == 409  # must be suspended first
    suspended = await client.post(
        f"/api/v1/platform/organizations/{org.id}/suspend", json={"note": "Unpaid invoices"}
    )
    assert suspended.json()["status"] == "suspended"

    act_as(admin, org)
    blocked = await client.get("/api/v1/appointments")
    assert blocked.status_code == 403 and "suspended" in blocked.json()["detail"]
    as_anyone()
    closed = await client.get("/api/v1/public/booking-settings", params={"organization": org.slug})
    assert closed.status_code == 404

    act_as(platform.owner)
    wrong = await client.request(
        "DELETE", f"/api/v1/platform/organizations/{org.id}", json={"confirm_slug": "nope-nope"}
    )
    assert wrong.status_code == 422
    gone = await client.request(
        "DELETE", f"/api/v1/platform/organizations/{org.id}", json={"confirm_slug": org.slug}
    )
    assert gone.status_code == 204
    async with platform.sessions() as db:
        await in_organization(db, None)
        assert await db.get(Organization, org.id) is None
        assert await db.get(User, admin.id) is None  # belonged nowhere else


def fake_id_token(**claims) -> str:
    def part(data: dict) -> str:
        return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()

    return f"{part({'alg': 'RS256'})}.{part(claims)}.signature"


async def google_round_trip(
    client, monkeypatch, *, email: str, sub: str, intent: str = "signin", nonce_ok: bool = True
):
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "client-123.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "secret")
    start = await client.get("/api/v1/auth/google/start", params={"intent": intent})
    assert start.status_code == 302
    query = parse_qs(urlparse(start.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"]

    async def exchange(code: str, verifier: str) -> str:
        assert code == "google-code" and len(verifier) > 40
        return fake_id_token(
            iss="https://accounts.google.com",
            aud=settings.GOOGLE_CLIENT_ID,
            exp=int(time.time()) + 300,
            nonce=query["nonce"][0] if nonce_ok else "other",
            sub=sub,
            email=email,
            email_verified=True,
            name="Ravi Kumar",
        )

    monkeypatch.setattr(google, "exchange_code", exchange)
    return await client.get(
        "/api/v1/auth/google/callback", params={"code": "google-code", "state": query["state"][0]}
    )


async def test_google_registers_new_people_and_links_existing_accounts(
    platform, client, monkeypatch
) -> None:
    new_email = f"ravi-{uuid4().hex[:6]}@gmail.com"
    callback = await google_round_trip(
        client, monkeypatch, email=new_email, sub=f"g-{uuid4()}", intent="register"
    )
    assert callback.status_code == 302
    location = callback.headers["location"]
    assert "/register#ticket=" in location
    ticket = location.split("#ticket=")[1]
    prefill = (await client.get("/api/v1/auth/verified-email", params={"ticket": ticket})).json()
    assert prefill == {"email": new_email, "name": "Ravi Kumar", "via": "google"}
    registered = await client.post(
        "/api/v1/organizations/register",
        json={
            "ticket": ticket,
            "full_name": "Ravi Kumar",
            "organization": org_body(f"ravi-{uuid4().hex[:6]}"),
        },
    )
    # Registering means accepting the terms of service and privacy policy.
    assert registered.status_code == 422 and "accept the terms" in registered.json()["detail"]
    registered = await client.post(
        "/api/v1/organizations/register",
        json={
            "ticket": ticket,
            "full_name": "Ravi Kumar",
            "organization": org_body(f"ravi-{uuid4().hex[:6]}"),
            "accept_terms": True,
        },
    )
    assert registered.status_code == 201  # no password needed: they sign in with Google
    assert registered.json()["google_linked"] and not registered.json()["has_password"]

    # Someone who already has a password account is linked and signed in.
    async with platform.sessions() as db:
        await in_organization(db, None)
        existing = make_user("existing")
        db.add(existing)
        await db.commit()
    client.cookies.clear()
    linked = await google_round_trip(client, monkeypatch, email=existing.email, sub="g-linked")
    assert linked.headers["location"].endswith("/") and "chess_session_id" in linked.headers.get(
        "set-cookie", ""
    )
    async with platform.sessions() as db:
        await in_organization(db, None)
        assert (await db.get(User, existing.id)).google_sub == "g-linked"


async def test_google_answers_that_fail_checks_are_refused(platform, client, monkeypatch) -> None:
    failed = await google_round_trip(
        client, monkeypatch, email="x@gmail.com", sub="g-x", nonce_ok=False
    )
    assert "google=failed" in failed.headers["location"]
    replay = await client.get(
        "/api/v1/auth/google/callback", params={"code": "google-code", "state": "unknown"}
    )
    assert "google=failed" in replay.headers["location"]


async def test_organisation_status_values_are_complete() -> None:
    assert {s.value for s in OrganizationStatus} == {"pending", "active", "suspended", "declined"}
