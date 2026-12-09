import smtplib
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

import structlog
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, EmailStr, TypeAdapter, ValidationError
from redis.exceptions import RedisError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_admin
from app.auth.models import AccountToken
from app.auth.session_store import SessionStore
from app.auth.tokens import issue_token
from app.core.config import settings
from app.core.mailer import build_message, send_message
from app.db.session import get_db_session
from app.insights import activity
from app.organizations.models import Membership, Organization
from app.organizations.service import require_seat
from app.scheduling import change_requests as cr
from app.scheduling.models import ChangeRequest
from app.users.models import Instructor, User

router = APIRouter(prefix="/admin/coaches", tags=["Team administration"])
logger = structlog.get_logger(__name__)
Db = Depends(get_db_session)
Admin = Depends(require_admin)


class CoachInviteIn(BaseModel):
    email: EmailStr
    role: Literal["admin", "coach"] = "coach"


class CoachActiveIn(BaseModel):
    active: bool


class CoachOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    # Existing rows may predate email validation; preserve them in the admin
    # list so one malformed legacy record cannot fail the whole response.
    email: str
    email_valid: bool
    full_name: str
    # "instructor" kept for coaches so existing screens keep working.
    role: Literal["instructor", "admin"]
    member_role: Literal["admin", "coach"]
    is_active: bool
    is_you: bool = False
    display_name: str
    timezone: str
    country_code: str | None
    # The coach profile in this organisation (skills); None for admins.
    instructor_id: str | None = None


class CoachInviteOut(BaseModel):
    email: EmailStr
    role: Literal["admin", "coach"]
    account_exists: bool
    registration_url: str
    expires_at: datetime
    email_sent: bool


class PasswordResetLinkOut(BaseModel):
    email: EmailStr
    reset_url: str
    expires_at: datetime
    email_sent: bool


def _one_time_url(path: str, token: str) -> str:
    # Keep bearer tokens in the fragment so they are not sent in HTTP requests or referrers.
    return f"{settings.FRONTEND_URL.rstrip('/')}{path}#token={token}"


def _is_valid_email(value: str) -> bool:
    try:
        TypeAdapter(EmailStr).validate_python(value)
    except ValidationError:
        return False
    return True


async def _email_account_link(
    db: AsyncSession,
    organization_id: UUID | None,
    recipient: str,
    purpose: str,
    url: str,
    *,
    organization: str = "your organisation",
    role: str = "coach",
) -> bool:
    if not settings.EMAIL_ENABLED:
        return False  # The admin shares the link by WhatsApp instead.
    if purpose == "coach_invitation":
        subject = f"You're invited to join {organization} on {settings.PRODUCT_NAME}"
        body = (
            f"An administrator invited you to join {organization} as {'an admin' if role == 'admin' else 'a coach'}.\n\n"
            f"Accept within 48 hours using this one-time link:\n{url}\n\n"
            "If you were not expecting this invitation, you can ignore this email."
        )
    else:
        subject = f"Reset your {settings.PRODUCT_NAME} password"
        body = (
            "An administrator requested a password reset for your account.\n\n"
            f"Set a new password within 30 minutes using this one-time link:\n{url}\n\n"
            "If you did not request this, contact the academy administrator."
        )
    try:
        await send_message(build_message(recipient, subject, body))
    except (OSError, smtplib.SMTPException) as exc:
        logger.warning(
            "coach_account_link_email_failed",
            purpose=purpose,
            error_type=type(exc).__name__,
        )
        await activity.count_now(db, activity.EMAIL_FAILED, organization_id)
        return False
    logger.info("coach_account_link_email_sent", purpose=purpose)
    await activity.count_now(db, activity.EMAIL_SENT, organization_id)
    return True


def _member_out(
    user: User, membership: Membership, profile: Instructor | None, actor: User
) -> dict:
    active = membership.is_active and user.is_active
    return {
        "id": user.id,
        "email": user.email,
        "email_valid": _is_valid_email(user.email),
        "full_name": user.full_name,
        "role": "admin" if membership.role == "admin" else "instructor",
        "member_role": membership.role,
        "is_active": active,
        "is_you": user.id == actor.id,
        "display_name": profile.display_name if profile else user.full_name,
        "timezone": profile.timezone if profile else "Not configured",
        "country_code": profile.country_code if profile else None,
        # The coach profile (skills, availability) in this organisation; None for admins.
        "instructor_id": str(profile.id) if profile else None,
    }


async def _member(db: AsyncSession, actor: User, user_id: UUID) -> tuple[User, Membership]:
    row = (
        await db.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(User.id == user_id, Membership.organization_id == actor.organization_id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Team member not found")
    return row[0], row[1]


async def _profile(db: AsyncSession, user_id: UUID) -> Instructor | None:
    # Row-level security limits this to the admin's organisation.
    return await db.scalar(select(Instructor).where(Instructor.user_id == user_id))


@router.get("", response_model=list[CoachOut])
async def list_coaches(db: AsyncSession = Db, actor: User = Admin) -> list[dict]:
    """Everyone in the organisation: admins and coaches, active or not."""
    rows = (
        await db.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.organization_id == actor.organization_id)
            .order_by(Membership.role, User.full_name, User.email)
        )
    ).all()
    profiles = {
        profile.user_id: profile for profile in (await db.scalars(select(Instructor))).all()
    }
    return [
        _member_out(user, membership, profiles.get(user.id), actor) for user, membership in rows
    ]


@router.post("/invitations", response_model=CoachInviteOut, status_code=status.HTTP_201_CREATED)
async def invite_coach(
    data: CoachInviteIn,
    db: AsyncSession = Db,
    actor: User = Admin,
) -> dict:
    """Invite a person as an admin or coach. People who already have an account join after signing in."""
    organization = await db.get(Organization, actor.organization_id)
    assert organization is not None
    email = str(data.email).strip().lower()
    existing = await db.scalar(select(User).where(User.email == email))
    if existing is not None:
        already = await db.scalar(
            select(Membership).where(
                Membership.user_id == existing.id,
                Membership.organization_id == organization.id,
                Membership.is_active.is_(True),
            )
        )
        if already is not None:
            raise HTTPException(
                status_code=409, detail="This person is already in your organisation"
            )

    now = datetime.now(UTC)
    await db.execute(
        update(AccountToken)
        .where(
            AccountToken.purpose == "coach_invitation",
            AccountToken.email == email,
            AccountToken.organization_id == organization.id,
            AccountToken.consumed_at.is_(None),
            AccountToken.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    await require_seat(db, organization, data.role)
    token, token_hash = issue_token()
    expires_at = now + timedelta(hours=48)
    db.add(
        AccountToken(
            purpose="coach_invitation",
            token_hash=token_hash,
            email=email,
            organization_id=organization.id,
            role=data.role,
            created_by_user_id=actor.id,
            expires_at=expires_at,
        )
    )
    await db.commit()
    registration_url = _one_time_url("/register/coach", token)
    email_sent = await _email_account_link(
        db,
        organization.id,
        email,
        "coach_invitation",
        registration_url,
        organization=organization.name,
        role=data.role,
    )
    return {
        "email": email,
        "role": data.role,
        "account_exists": existing is not None,
        "registration_url": registration_url,
        "expires_at": expires_at,
        "email_sent": email_sent,
    }


async def _active_admin_count(db: AsyncSession, organization_id: UUID) -> int:
    return len(
        (
            await db.scalars(
                select(Membership.id)
                .join(User, User.id == Membership.user_id)
                .where(
                    Membership.organization_id == organization_id,
                    Membership.role == "admin",
                    Membership.is_active.is_(True),
                    User.is_active.is_(True),
                )
            )
        ).all()
    )


@router.patch("/{user_id}/active", response_model=CoachOut)
async def set_coach_active(
    user_id: UUID,
    data: CoachActiveIn,
    db: AsyncSession = Db,
    actor: User = Admin,
) -> dict:
    """Turn a person's access to *this* organisation on or off (their account stays)."""
    user, membership = await _member(db, actor, user_id)
    if not data.active and membership.role == "admin":
        if user.id == actor.id:
            raise HTTPException(409, "You can't deactivate yourself. Ask another admin.")
        if await _active_admin_count(db, membership.organization_id) <= 1:
            raise HTTPException(409, "An organisation needs at least one active admin.")
    if data.active and not membership.is_active:
        organization = await db.get(Organization, membership.organization_id)
        assert organization is not None
        await require_seat(db, organization, membership.role)
    membership.is_active = data.active
    profile = await _profile(db, user.id)
    if not data.active and profile is not None:
        # A deactivated coach can no longer follow up, so close their open requests
        # instead of leaving them in the approval queue forever.
        await db.execute(
            update(ChangeRequest)
            .where(
                ChangeRequest.instructor_id == profile.id,
                ChangeRequest.status == cr.PENDING,
            )
            .values(
                status=cr.WITHDRAWN,
                review_note="Closed automatically: the coach was deactivated.",
                updated_at=datetime.now(UTC),
            )
        )
    await db.commit()
    if not data.active:
        try:
            # Sessions are per person; they re-enter any other organisation on next sign-in.
            await SessionStore.destroy_user_sessions(user.id)
        except RedisError:
            logger.warning("deactivated_member_session_cleanup_failed", user_id=str(user.id))
    return _member_out(user, membership, profile, actor)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_coach(
    user_id: UUID,
    db: AsyncSession = Db,
    actor: User = Admin,
) -> Response:
    """Remove a person from this organisation. Their account and other memberships stay."""
    user, membership = await _member(db, actor, user_id)
    if user.id == actor.id:
        raise HTTPException(409, "You can't remove yourself. Ask another admin.")
    if (
        membership.role == "admin"
        and await _active_admin_count(db, membership.organization_id) <= 1
    ):
        raise HTTPException(409, "An organisation needs at least one active admin.")
    profile = await _profile(db, user.id)
    try:
        if profile is not None:
            await db.delete(profile)
        await db.delete(membership)
        await db.flush()
        # Remove the account itself only if it belongs to nobody else now.
        others = await db.scalar(select(Membership.id).where(Membership.user_id == user.id))
        if others is None and not user.is_platform_owner:
            await db.delete(user)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This coach has appointment or other records that must be preserved. Deactivate them instead.",
        ) from exc

    try:
        await SessionStore.destroy_user_sessions(user_id)
    except RedisError:
        # The database change already makes this user unauthorized. Record
        # the cache cleanup problem without reporting a failed deletion.
        logger.warning("deleted_member_session_cleanup_failed", user_id=str(user_id))

    logger.info("organization_member_removed", actor_id=str(actor.id), user_id=str(user_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{user_id}/password-reset", response_model=PasswordResetLinkOut)
async def issue_password_reset(
    user_id: UUID,
    db: AsyncSession = Db,
    actor: User = Admin,
) -> dict:
    user, _membership = await _member(db, actor, user_id)
    if user.id == actor.id:
        raise HTTPException(409, "Change your own password under My profile → Password & security.")
    # Admins only see their own organisation. Someone who also belongs elsewhere (or runs the
    # platform) resets their own password, so one organisation can't take over a shared account.
    other = await db.scalar(
        select(Membership.id).where(
            Membership.user_id == user.id, Membership.organization_id != actor.organization_id
        )
    )
    if other is not None or user.is_platform_owner:
        raise HTTPException(
            409,
            "This person also belongs to another organisation, so only they can reset their "
            "password (Forgot password on the sign-in page).",
        )
    if not _is_valid_email(user.email):
        raise HTTPException(
            status_code=409,
            detail="This coach account has an invalid email address. Correct it before issuing a reset link.",
        )

    now = datetime.now(UTC)
    await db.execute(
        update(AccountToken)
        .where(
            AccountToken.purpose.in_(("coach_password_reset", "password_reset")),
            AccountToken.user_id == user.id,
            AccountToken.consumed_at.is_(None),
            AccountToken.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    token, token_hash = issue_token()
    expires_at = now + timedelta(minutes=30)
    db.add(
        AccountToken(
            purpose="password_reset",
            token_hash=token_hash,
            email=user.email,
            user_id=user.id,
            created_by_user_id=actor.id,
            expires_at=expires_at,
        )
    )
    await db.commit()
    reset_url = _one_time_url("/reset-password", token)
    email_sent = await _email_account_link(
        db, actor.organization_id, user.email, "coach_password_reset", reset_url
    )
    return {
        "email": user.email,
        "reset_url": reset_url,
        "expires_at": expires_at,
        "email_sent": email_sent,
    }
