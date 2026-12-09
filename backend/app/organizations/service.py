"""Organisation rules shared by registration, invitations, the owner console and the CLI."""

import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select

from app.auth.models import AccountToken
from app.custom_fields import service as custom_fields
from app.organizations.models import (
    RESERVED_SLUGS,
    SLUG_PATTERN,
    MemberRole,
    Membership,
    Organization,
    PlatformAuditEvent,
)
from app.tenancy import bind_organization
from app.users.models import Instructor, User


@dataclass(frozen=True)
class SeatUsage:
    admins: int
    coaches: int
    admin_limit: int
    coach_limit: int
    pending_admin_invites: int
    pending_coach_invites: int

    @property
    def admins_left(self) -> int:
        return max(0, self.admin_limit - self.admins - self.pending_admin_invites)

    @property
    def coaches_left(self) -> int:
        return max(0, self.coach_limit - self.coaches - self.pending_coach_invites)

    def as_dict(self) -> dict[str, int]:
        return {
            "admins": self.admins,
            "coaches": self.coaches,
            "admin_limit": self.admin_limit,
            "coach_limit": self.coach_limit,
            "pending_admin_invites": self.pending_admin_invites,
            "pending_coach_invites": self.pending_coach_invites,
            "admins_left": self.admins_left,
            "coaches_left": self.coaches_left,
        }


async def seat_usage(db: Any, organization: Organization) -> SeatUsage:
    members = dict(
        (
            await db.execute(
                select(Membership.role, func.count())
                .join(User, User.id == Membership.user_id)
                .where(
                    Membership.organization_id == organization.id,
                    Membership.is_active.is_(True),
                    User.is_active.is_(True),
                )
                .group_by(Membership.role)
            )
        ).all()
    )
    # Unused invitations hold a seat, so an organisation can't invite past its limit.
    invites = dict(
        (
            await db.execute(
                select(AccountToken.role, func.count())
                .where(
                    AccountToken.organization_id == organization.id,
                    AccountToken.purpose == "coach_invitation",
                    AccountToken.consumed_at.is_(None),
                    AccountToken.revoked_at.is_(None),
                    AccountToken.expires_at > datetime.now(UTC),
                )
                .group_by(AccountToken.role)
            )
        ).all()
    )
    return SeatUsage(
        admins=members.get("admin", 0),
        coaches=members.get("coach", 0),
        admin_limit=organization.admin_limit,
        coach_limit=organization.coach_limit,
        pending_admin_invites=invites.get("admin", 0),
        pending_coach_invites=invites.get("coach", 0),
    )


async def require_seat(
    db: Any, organization: Organization, role: str, *, counting_invite: bool = False
) -> None:
    """Refuse when the plan has no free seat for this role (an invitation already holds one)."""
    usage = await seat_usage(db, organization)
    left = usage.admins_left if role == MemberRole.ADMIN.value else usage.coaches_left
    if counting_invite:
        left += 1  # this person's own invitation is already counted
    if left <= 0:
        label = "admin" if role == MemberRole.ADMIN.value else "coach"
        raise HTTPException(
            409,
            f"Your plan has no free {label} seats. Ask for more seats or upgrade to Premium "
            "under Organisation → Plan.",
        )


async def join_organization(
    db: Any,
    *,
    user: User,
    organization: Organization,
    role: str,
    display_name: str | None = None,
    timezone: str | None = None,
    country_code: str | None = None,
    skills: dict[str, Any] | None = None,
) -> Membership:
    """Give a person a role in an organisation (and a coach profile there, for coaches).

    ``skills``: the coach's answers to the organisation's sign-up questions (checked here).
    """
    membership = await db.scalar(
        select(Membership).where(
            Membership.user_id == user.id, Membership.organization_id == organization.id
        )
    )
    if membership is None:
        membership = Membership(user_id=user.id, organization_id=organization.id, role=role)
        db.add(membership)
    else:
        membership.role = role
        membership.is_active = True
    await db.flush()
    if role == MemberRole.COACH.value:
        await bind_organization(db, organization.id)
        clean = await custom_fields.clean_signup_values(db, skills) if skills is not None else {}
        profile = await db.scalar(select(Instructor).where(Instructor.user_id == user.id))
        if profile is None:
            db.add(
                Instructor(
                    user_id=user.id,
                    display_name=display_name or user.full_name,
                    timezone=timezone or organization.timezone,
                    country_code=country_code or organization.country_code,
                    is_available_for_booking=True,
                    custom_values=clean,
                )
            )
            await db.flush()
        elif clean:
            profile.custom_values = {**(profile.custom_values or {}), **clean}
    return membership


def audit(
    db: Any,
    action: str,
    *,
    actor: User | None,
    organization_id: UUID | None = None,
    **detail: Any,
) -> None:
    db.add(
        PlatformAuditEvent(
            actor_id=actor.id if actor else None,
            action=action,
            organization_id=organization_id,
            detail={
                key: (str(value) if isinstance(value, UUID) else value)
                for key, value in detail.items()
            },
        )
    )


def slugify(name: str) -> str:
    """'Thirumal Chess Academy!' -> 'thirumal-chess-academy' (ASCII, 3-40 characters)."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
    return slug[:40].strip("-")


def slug_problem(slug: str) -> str | None:
    if not re.fullmatch(SLUG_PATTERN, slug):
        return "Use 3-40 lowercase letters, numbers and hyphens, starting and ending with a letter or number."
    if slug in RESERVED_SLUGS:
        return "That web name is reserved. Try another."
    return None


async def slug_available(db: Any, slug: str) -> bool:
    return not await db.scalar(select(Organization.id).where(Organization.slug == slug))


def reference_prefix(name: str) -> str:
    """Initials for booking references: 'Thirumal Chess Academy' -> 'TCA'."""
    words = [w for w in re.split(r"[^A-Za-z0-9]+", unicodedata.normalize("NFKD", name)) if w]
    initials = "".join(word[0] for word in words).upper()
    letters = re.sub(r"[^A-Z]", "", initials)
    return (letters or "BK")[:4].ljust(2, "X")
