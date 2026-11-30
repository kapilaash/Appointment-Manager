"""Who is signed in, which organisation they are working in, and what they may do there.

- ``get_authenticated_user``: any signed-in person (account pages, switching organisation,
  waiting-for-approval screens). No organisation data is reachable.
- ``get_current_user``: a member of an *active* organisation. Binds the database session to
  that organisation (row-level security) and sets ``user.role`` / ``user.organization_id``.
- ``require_admin``: an admin of the active organisation.
- ``require_platform_owner``: the separate Infinity Scheduler owner account.
"""

import uuid

from fastapi import Cookie, Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.session_store import SessionStore
from app.core.config import settings
from app.db.session import get_db_session
from app.organizations.models import Membership, Organization, OrganizationStatus
from app.tenancy import bind_organization, bypass_scope
from app.users.models import User, UserRole

SESSION_ORG_KEY = "org_id"


async def active_memberships(db: AsyncSession, user_id: uuid.UUID) -> list[Membership]:
    """The person's active memberships, most recently used first (any organisation status)."""
    rows = await db.scalars(
        select(Membership)
        .join(Organization, Organization.id == Membership.organization_id)
        .where(Membership.user_id == user_id, Membership.is_active.is_(True))
        .order_by(Membership.last_used_at.desc().nulls_last(), Membership.created_at)
    )
    return list(rows.all())


def choose_membership(memberships: list[Membership], preferred: str | None) -> Membership | None:
    """The preferred organisation if still available, else the most recently used one."""
    for membership in memberships:
        if preferred and str(membership.organization_id) == preferred:
            return membership
    return memberships[0] if memberships else None


async def get_authenticated_user(
    request: Request,
    db: AsyncSession = Depends(get_db_session),
    chess_session_id: str | None = Cookie(default=None, alias=settings.SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> User:
    if not chess_session_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")

    session_data = await SessionStore.get_session(chess_session_id)
    if not session_data:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or invalid"
        )

    # Verify CSRF for state-mutating requests
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and (
        not x_csrf_token or not await SessionStore.validate_csrf(chess_session_id, x_csrf_token)
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid CSRF token")

    user = await db.scalar(select(User).where(User.id == uuid.UUID(session_data["user_id"])))
    if not user or not user.is_active:
        await SessionStore.destroy_session(chess_session_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User inactive or removed"
        )
    request.state.session_id = chess_session_id
    request.state.session_org_id = session_data.get(SESSION_ORG_KEY)
    return user


async def get_current_user(
    request: Request,
    user: User = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> User:
    membership = choose_membership(
        await active_memberships(db, user.id), getattr(request.state, "session_org_id", None)
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of an organisation yet",
        )
    organization = membership.organization
    if organization.status != OrganizationStatus.ACTIVE.value:
        detail = {
            OrganizationStatus.PENDING.value: "Your organisation is waiting for approval",
            OrganizationStatus.SUSPENDED.value: "This organisation has been suspended",
            OrganizationStatus.DECLINED.value: "This organisation's registration was declined",
        }[organization.status]
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)

    await bind_organization(db, organization.id)
    user.role = UserRole.from_membership(membership.role)
    user.organization_id = organization.id
    request.state.organization = organization
    # Coach profile in *this* organisation (row-level security hides the others).
    await db.refresh(user, attribute_names=["instructor_profile"])
    if str(organization.id) != request.state.session_org_id:
        await SessionStore.update_session(
            request.state.session_id, {SESSION_ORG_KEY: str(organization.id)}
        )
    return user


async def get_user_in_optional_organization(
    request: Request,
    user: User = Depends(get_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> User:
    """Signed-in person, bound to their active organisation when they have one.

    For features that also serve people without an active organisation (the platform owner,
    someone waiting for approval): the notification bell and push devices.
    """
    membership = choose_membership(
        await active_memberships(db, user.id), getattr(request.state, "session_org_id", None)
    )
    if membership and membership.organization.status == OrganizationStatus.ACTIVE.value:
        await bind_organization(db, membership.organization_id)
        user.role = UserRole.from_membership(membership.role)
        user.organization_id = membership.organization_id
    else:
        await bind_organization(db, None)
    return user


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Administrator permissions required"
        )
    return current_user


async def require_instructor_or_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role not in (UserRole.ADMIN, UserRole.INSTRUCTOR):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
    return current_user


async def require_platform_owner(
    user: User = Depends(get_authenticated_user), db: AsyncSession = Depends(get_db_session)
) -> User:
    """The Infinity Scheduler owner. Sees every organisation (deliberately), never their clients."""
    if not user.is_platform_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform owner only")
    if not user.mfa_enabled and settings.ENVIRONMENT.lower() == "production":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Turn on two-step sign-in before using the owner console",
        )
    await bypass_scope(db)
    return user


__all__ = [
    "active_memberships",
    "choose_membership",
    "get_authenticated_user",
    "get_current_user",
    "get_user_in_optional_organization",
    "require_admin",
    "require_instructor_or_admin",
    "require_platform_owner",
]
