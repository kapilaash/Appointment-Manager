"""Registering a new organisation, verifying email addresses, and Google sign-in.

A person proves they own their email (Google, or a 6-digit emailed code), then registers an
organisation. It starts as *pending* until the platform owner approves it.
"""

from datetime import UTC, datetime
from typing import Literal
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import structlog
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field, field_validator
from redis.exceptions import RedisError
from sqlalchemy import func, null, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.auth import google, verification
from app.auth.dependencies import get_authenticated_user
from app.auth.models import AccountToken
from app.auth.passwords import password_problem
from app.auth.routes import _run_password_work, _sign_in, describe_user
from app.auth.schemas import UserResponse
from app.auth.session_store import get_redis_client
from app.auth.tokens import token_digest
from app.core.config import settings
from app.core.mailer import build_message, send_message
from app.core.security import hash_password
from app.db.session import get_db_session
from app.insights import activity
from app.organizations.models import Membership, Organization, OrganizationStatus, Plan
from app.organizations.service import (
    audit,
    join_organization,
    reference_prefix,
    require_seat,
    slug_available,
    slug_problem,
    slugify,
)
from app.scheduling import bookings
from app.scheduling.models import OutboxEvent
from app.tenancy import bind_organization
from app.users.models import User

router = APIRouter(prefix="/api/v1", tags=["Registration"])
logger = structlog.get_logger(__name__)

PLATFORM_EVENT_PREFIX = "platform."
ORGANIZATION_REGISTERED = "platform.organization_registered"


class OrganizationIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str = Field(min_length=3, max_length=40)
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    timezone: str = Field(min_length=1, max_length=80)
    contact_phone: str | None = Field(default=None, max_length=40)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        return " ".join(value.split())

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str) -> str:
        value = value.strip().lower()
        problem = slug_problem(value)
        if problem:
            raise ValueError(problem)
        return value

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Choose a valid time zone") from exc
        return value

    @field_validator("contact_phone")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return bookings.normalize_phone(value, None)


class RegisterIn(BaseModel):
    ticket: str = Field(min_length=20, max_length=200)
    full_name: str = Field(min_length=1, max_length=150)
    # Required unless the email was verified with Google (they can sign in with Google).
    password: str | None = Field(default=None, max_length=128)
    organization: OrganizationIn
    # The registering admin accepts the terms of service and the privacy policy.
    accept_terms: bool = False


class CreateOrganizationIn(BaseModel):
    organization: OrganizationIn
    accept_terms: bool = False


def _require_terms(accepted: bool) -> None:
    if not accepted:
        raise HTTPException(422, "Please accept the terms of service and privacy policy.")


class EmailIn(BaseModel):
    email: EmailStr


class CodeIn(EmailIn):
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


# --- what the sign-in and registration pages can offer


@router.get("/public/platform")
async def platform_info() -> dict:
    return {
        "product_name": settings.PRODUCT_NAME,
        "email_enabled": settings.EMAIL_ENABLED,
        "google_enabled": google.google_enabled(),
        "registration_open": True,
        "legal": {
            "name": settings.LEGAL_NAME or None,
            "contact_email": settings.LEGAL_CONTACT_EMAIL or settings.PLATFORM_OWNER_EMAIL or None,
            "address": settings.LEGAL_ADDRESS or None,
            "terms_version": settings.TERMS_VERSION,
        },
    }


@router.get("/public/organizations/slug-check")
async def check_slug(
    slug: str = Query(default="", max_length=60),
    name: str = Query(default="", max_length=120),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    """Is this web name free? Suggest one from the organisation name when none is given."""
    candidate = (slug or slugify(name)).strip().lower()
    problem = slug_problem(candidate) if candidate else "Choose a web name"
    available = problem is None and await slug_available(db, candidate)
    suggestion = candidate
    if not available and candidate and problem is None:
        for number in range(2, 50):
            option = f"{candidate[:36]}-{number}"
            if await slug_available(db, option):
                suggestion = option
                break
    return {
        "slug": candidate,
        "available": available,
        "problem": problem if problem else (None if available else "That web name is taken."),
        "suggestion": suggestion,
    }


# --- email codes


@router.post("/auth/email-codes", status_code=202)
async def send_email_code(
    data: EmailIn, request: Request, db: AsyncSession = Depends(get_db_session)
) -> dict:
    """Email a 6-digit code. The reply is the same whether or not an account exists."""
    if not settings.EMAIL_ENABLED:
        raise HTTPException(503, "Email codes aren't available on this server. Use Google instead.")
    email = str(data.email).strip().lower()
    try:
        code = await verification.create_code(
            get_redis_client(), email, request.client.host if request.client else "unknown"
        )
    except RedisError as exc:
        raise HTTPException(503, "Verification is temporarily unavailable.") from exc
    subject, body = verification.code_email(code)
    try:
        await send_message(build_message(email, subject, body))
    except OSError as exc:
        logger.warning("verification_email_failed", error_type=type(exc).__name__)
        await activity.count_now(db, activity.EMAIL_FAILED)
        raise HTTPException(503, "The code couldn't be sent. Try again in a moment.") from exc
    await activity.count_now(db, activity.EMAIL_SENT)
    return {"message": "We sent a 6-digit code. Check your inbox and spam folder."}


@router.post("/auth/email-codes/verify")
async def verify_email_code(data: CodeIn) -> dict:
    email = str(data.email).strip().lower()
    redis = get_redis_client()
    try:
        if not await verification.check_code(redis, email, data.code):
            raise HTTPException(400, "That code isn't right or has expired.")
        ticket = await verification.issue_ticket(redis, email, via="email")
    except RedisError as exc:
        raise HTTPException(503, "Verification is temporarily unavailable.") from exc
    return {"ticket": ticket, "email": email}


@router.get("/auth/verified-email")
async def verified_email(ticket: str = Query(min_length=20, max_length=200)) -> dict:
    """What a ticket proves, so the registration form can show it (does not use it up)."""
    found = await verification.peek_ticket(get_redis_client(), ticket)
    if found is None:
        raise HTTPException(404, "This verification has expired. Please verify your email again.")
    return {"email": found["email"], "name": found.get("name") or "", "via": found.get("via")}


# --- creating organisations


async def _create_pending_organization(
    db: AsyncSession, user: User, data: OrganizationIn
) -> Organization:
    # One application at a time, so the queue can't be flooded from one account.
    pending = await db.scalar(
        select(func.count())
        .select_from(Organization)
        .where(Organization.created_by == user.id, Organization.status == "pending")
    )
    if pending:
        raise HTTPException(409, "You already have an organisation waiting for approval.")
    if not await slug_available(db, data.slug):
        raise HTTPException(409, "That web name is taken. Choose another.")
    free = await db.scalar(select(Plan).where(Plan.code == "free"))
    if free is None:
        raise HTTPException(503, "Plans aren't set up yet. Please try again later.")
    organization = Organization(
        name=data.name,
        slug=data.slug,
        status=OrganizationStatus.PENDING.value,
        country_code=data.country_code,
        timezone=data.timezone,
        contact_phone=data.contact_phone,
        reference_prefix=reference_prefix(data.name),
        plan_id=free.id,
        created_by=user.id,
        terms_version=settings.TERMS_VERSION,
        terms_accepted_at=datetime.now(UTC),
    )
    db.add(organization)
    await db.flush()
    db.add(Membership(user_id=user.id, organization_id=organization.id, role="admin"))
    audit(
        db,
        "organization.registered",
        actor=user,
        organization_id=organization.id,
        name=organization.name,
        slug=organization.slug,
    )
    # Tell the platform owner (bell, push and email) through the reliable outbox.
    await bind_organization(db, None)
    db.add(
        OutboxEvent(
            event_type=ORGANIZATION_REGISTERED,
            aggregate_id=organization.id,
            payload={"organization_id": str(organization.id)},
            processing_status="pending",
            attempt_count=0,
            organization_id=null(),  # addressed to the platform owner
        )
    )
    return organization


async def _limit_registrations(request: Request) -> None:
    redis = get_redis_client()
    key = f"register:{token_digest(request.client.host if request.client else 'unknown')}"
    try:
        count = await redis.incr(key)
        if count == 1:
            await redis.expire(key, 3600)
    except RedisError as exc:
        raise HTTPException(503, "Registration is temporarily unavailable.") from exc
    if int(count) > settings.REGISTRATIONS_PER_IP_PER_HOUR:
        raise HTTPException(429, "Too many registrations from this network. Try again later.")


@router.post("/organizations/register", response_model=UserResponse, status_code=201)
async def register_organization(
    data: RegisterIn,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db_session),
) -> UserResponse:
    """A new person registers their organisation (after verifying their email)."""
    _require_terms(data.accept_terms)
    await _limit_registrations(request)
    redis = get_redis_client()
    proof = await verification.peek_ticket(redis, data.ticket)
    if proof is None:
        raise HTTPException(400, "Your email verification expired. Please verify again.")
    email = proof["email"]
    if await db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(
            409, "You already have an account. Sign in, then register your organisation."
        )
    google_sub = proof.get("sub") if proof.get("via") == "google" else None
    if not google_sub and not data.password:
        raise HTTPException(422, "Choose a password.")
    if data.password and (problem := password_problem(data.password, email=email)):
        raise HTTPException(422, problem)
    user = User(
        email=email,
        full_name=" ".join(data.full_name.split()),
        password_hash=(
            await _run_password_work(hash_password, data.password) if data.password else None
        ),
        google_sub=google_sub,
        email_verified_at=datetime.now(UTC),
        is_active=True,
    )
    db.add(user)
    await db.flush()
    await _create_pending_organization(db, user, data.organization)
    if await verification.use_ticket(redis, data.ticket) is None:
        await db.rollback()
        raise HTTPException(400, "Your email verification expired. Please verify again.")
    await db.commit()
    return await _sign_in(response, user, db)


@router.post("/organizations", response_model=UserResponse, status_code=201)
async def create_organization(
    data: CreateOrganizationIn,
    request: Request,
    user: User = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> UserResponse:
    """Someone who already has an account registers another organisation."""
    _require_terms(data.accept_terms)
    await _limit_registrations(request)
    if user.is_platform_owner:
        raise HTTPException(409, "Use a separate account to run an organisation.")
    organization = await _create_pending_organization(db, user, data.organization)
    await db.commit()
    from app.auth.session_store import SessionStore

    await SessionStore.update_session(request.state.session_id, {"org_id": str(organization.id)})
    return await describe_user(db, user, str(organization.id))


# --- Google


@router.get("/auth/google/start")
async def google_start(
    intent: Literal["signin", "register", "invite"] = "signin",
    invitation: str | None = Query(default=None, max_length=200),
) -> RedirectResponse:
    try:
        url = await google.start(get_redis_client(), intent=intent, invitation=invitation)
    except RedisError as exc:
        raise HTTPException(503, "Sign-in is temporarily unavailable.") from exc
    return RedirectResponse(url, status_code=302)


def _back_to_app(path: str) -> RedirectResponse:
    return RedirectResponse(f"{settings.FRONTEND_URL.rstrip('/')}{path}", status_code=302)


@router.get("/auth/google/callback")
async def google_callback(
    request: Request,
    code: str | None = Query(default=None, max_length=2000),
    state: str | None = Query(default=None, max_length=200),
    error: str | None = Query(default=None, max_length=200),
    db: AsyncSession = Depends(get_db_session),
) -> RedirectResponse:
    if error or not code or not state:
        return _back_to_app("/?google=cancelled")
    redis = get_redis_client()
    try:
        identity, attempt = await google.finish(redis, code=code, state=state)
    except HTTPException as exc:
        return _back_to_app(f"/?google=failed&message={quote(str(exc.detail))}")

    user = await db.scalar(select(User).where(User.google_sub == identity["sub"]))
    if user is None:
        user = await db.scalar(select(User).where(User.email == identity["email"]))
        if user is not None and user.google_sub is None:
            # Google confirmed this address, so it's the same person: link the accounts.
            user.google_sub = identity["sub"]
            user.email_verified_at = user.email_verified_at or datetime.now(UTC)

    if attempt["intent"] == "invite" and attempt.get("invitation"):
        return await _google_invitation(request, db, identity, user, attempt["invitation"])

    if user is None:
        # A new person: continue registration with Google's verified email.
        ticket = await verification.issue_ticket(
            redis, identity["email"], via="google", sub=identity["sub"], name=identity["name"]
        )
        return _back_to_app(f"/register#ticket={ticket}")
    if not user.is_active:
        return _back_to_app("/?google=failed&message=" + quote("This account is deactivated."))
    if user.mfa_enabled:
        # Two-step sign-in still applies; Google replaces only the password step.
        return _back_to_app(
            "/?google=failed&message="
            + quote("Your account uses two-step sign-in: sign in with your password and code.")
        )
    await db.commit()
    redirect = _back_to_app("/")
    await _sign_in(redirect, user, db)
    return redirect


async def _google_invitation(
    request: Request, db: AsyncSession, identity: dict, user: User | None, raw_token: str
) -> RedirectResponse:
    token = await db.scalar(
        select(AccountToken)
        .where(
            AccountToken.token_hash == token_digest(raw_token),
            AccountToken.purpose == "coach_invitation",
            AccountToken.consumed_at.is_(None),
            AccountToken.revoked_at.is_(None),
            AccountToken.expires_at > datetime.now(UTC),
        )
        .with_for_update()
    )
    organization = await db.get(Organization, token.organization_id) if token else None
    if token is None or organization is None or organization.status != "active":
        return _back_to_app("/?google=failed&message=" + quote("This invitation has expired."))
    if token.email.strip().lower() != identity["email"]:
        return _back_to_app(
            "/?google=failed&message="
            + quote("Use the Google account for the email address that was invited.")
        )
    role = token.role or "coach"
    try:
        await require_seat(db, organization, role, counting_invite=True)
    except HTTPException as exc:
        return _back_to_app("/?google=failed&message=" + quote(str(exc.detail)))
    if user is None:
        user = User(
            email=identity["email"],
            full_name=identity["name"] or identity["email"].split("@")[0],
            google_sub=identity["sub"],
            email_verified_at=datetime.now(UTC),
            is_active=True,
        )
        db.add(user)
        await db.flush()
    membership = await join_organization(db, user=user, organization=organization, role=role)
    membership.last_used_at = datetime.now(UTC)
    token.consumed_at = datetime.now(UTC)
    await db.commit()
    redirect = _back_to_app("/")
    await _sign_in(redirect, user, db)
    return redirect


@router.get("/public/organizations/{slug}/logo")
async def organization_logo(slug: str, db: AsyncSession = Depends(get_db_session)) -> Response:
    """An active organisation's logo, for its booking pages. Cached; the URL changes on upload."""
    found = await db.scalar(
        select(Organization)
        .options(undefer(Organization.logo))
        .where(Organization.slug == slug, Organization.status == OrganizationStatus.ACTIVE.value)
    )
    if found is None or not found.logo or not found.logo_type:
        raise HTTPException(404, "No logo")
    return Response(
        content=found.logo,
        media_type=found.logo_type,
        headers={
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
        },
    )
