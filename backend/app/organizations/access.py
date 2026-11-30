"""Who is active where: helpers shared by routes and the worker."""

from typing import Any
from uuid import UUID

from sqlalchemy import and_, exists, func, select
from sqlalchemy.sql.elements import ColumnElement

from app.organizations.models import Membership
from app.users.models import Instructor, User


def coach_is_active_here() -> ColumnElement[bool]:
    """SQL: the coach's account is active and their membership in this organisation is active.

    Use in queries that already join ``User`` on ``Instructor.user_id``.
    """
    return and_(
        User.is_active.is_(True),
        exists().where(
            Membership.user_id == Instructor.user_id,
            Membership.organization_id == Instructor.organization_id,
            Membership.is_active.is_(True),
        ),
    )


async def coach_active(db: Any, coach: Instructor) -> bool:
    found = await db.scalar(
        select(func.count())
        .select_from(Instructor)
        .join(User, User.id == Instructor.user_id)
        .where(Instructor.id == coach.id, coach_is_active_here())
    )
    return bool(found)


async def active_admins(db: Any, organization_id: UUID) -> list[User]:
    """Active admins of one organisation (for alerts)."""
    return list(
        (
            await db.scalars(
                select(User)
                .join(Membership, Membership.user_id == User.id)
                .where(
                    Membership.organization_id == organization_id,
                    Membership.role == "admin",
                    Membership.is_active.is_(True),
                    User.is_active.is_(True),
                )
            )
        ).all()
    )


async def member_active(db: Any, user_id: UUID, organization_id: UUID) -> bool:
    found = await db.scalar(
        select(func.count())
        .select_from(Membership)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.user_id == user_id,
            Membership.organization_id == organization_id,
            Membership.is_active.is_(True),
            User.is_active.is_(True),
        )
    )
    return bool(found)
