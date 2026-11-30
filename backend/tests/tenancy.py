"""Test helpers: organisations, memberships, and acting as a signed-in person."""

from collections.abc import AsyncIterator
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth.dependencies import get_authenticated_user
from app.db.session import get_db_session
from app.main import app
from app.organizations.models import Membership, Organization, Plan
from app.tenancy import bind_organization, bypass_scope
from app.users.models import User


async def free_plan(db: AsyncSession) -> Plan:
    plan = await db.scalar(select(Plan).where(Plan.code == "free"))
    if plan is None:
        plan = Plan(code="free", name="Free", price_minor=0, max_admins=1, max_coaches=10)
        db.add(plan)
        await db.flush()
    return plan


async def make_organization(
    db: AsyncSession, *, name: str | None = None, status: str = "active", **extra
) -> Organization:
    suffix = uuid4().hex[:8]
    organization = Organization(
        name=name or f"Org {suffix}",
        slug=f"org-{suffix}",
        status=status,
        timezone="UTC",
        reference_prefix="TST",
        plan_id=(await free_plan(db)).id,
        **extra,
    )
    db.add(organization)
    await db.flush()
    return organization


async def add_member(
    db: AsyncSession, organization: Organization, user: User, role: str, active: bool = True
) -> Membership:
    membership = Membership(
        user_id=user.id, organization_id=organization.id, role=role, is_active=active
    )
    db.add(membership)
    await db.flush()
    return membership


def make_user(label: str, **extra) -> User:
    return User(
        email=f"{label}-{uuid4()}@example.test",
        password_hash="x",
        full_name=label.title(),
        **extra,
    )


async def in_organization(db: AsyncSession, organization_id: UUID | None) -> AsyncSession:
    """Bind a test session to one organisation (or across all with None)."""
    if organization_id is None:
        await bypass_scope(db)
    else:
        await bind_organization(db, organization_id)
    return db


def act_as_member(sessions: async_sessionmaker[AsyncSession], acting: SimpleNamespace) -> None:
    """Route requests through the real organisation checks as ``acting.user`` in ``acting.org``.

    Only the cookie/session lookup is replaced; get_current_user, require_admin and
    row-level security run for real.
    """

    async def override_session() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            yield session

    async def override_identity(
        request: Request, db: AsyncSession = Depends(get_db_session)
    ) -> User:
        user = await db.scalar(select(User).where(User.id == acting.user.id))
        assert user is not None
        request.state.session_id = "test-session"
        request.state.session_org_id = str(acting.org.id) if acting.org else None
        return user

    app.dependency_overrides[get_db_session] = override_session
    app.dependency_overrides[get_authenticated_user] = override_identity


def org_sessions(sessions: async_sessionmaker[AsyncSession], organization_id: UUID | None):
    """A session factory whose sessions are bound to one organisation (None = all)."""
    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            await in_organization(session, organization_id)
            yield session

    return factory
