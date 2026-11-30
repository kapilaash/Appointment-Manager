"""Organisation scoping for database work (see docs/multi-organisation-design.md).

Row-level security policies compare each row's ``organization_id`` with the transaction
setting ``app.org_id``. This module sets that value at the start of every transaction, from
``session.info``, so every query in a request is automatically limited to one organisation.

- ``bind_organization(db, org_id)``: request/job work for one organisation.
- ``bypass_scope(db)``: deliberate cross-organisation work (scheduled jobs, the platform owner
  console, sign-in lookups). Use sparingly.
"""

from typing import Any
from uuid import UUID

from sqlalchemy import event, text
from sqlalchemy.engine import Engine
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

ORG_KEY = "tenant_org_id"
BYPASS_KEY = "tenant_bypass"

_APPLY = text(
    "select set_config('app.org_id', :org, true), set_config('app.bypass_rls', :bypass, true)"
)


@event.listens_for(Session, "after_begin")
def _apply_scope(session: Session, _transaction: Any, connection: Any) -> None:
    # Always set both values: they are transaction-local, so nothing leaks between requests.
    connection.execute(
        _APPLY,
        {
            "org": session.info.get(ORG_KEY) or "",
            "bypass": "on" if session.info.get(BYPASS_KEY) else "off",
        },
    )


async def _reapply(db: AsyncSession) -> None:
    if db.in_transaction():
        await db.execute(
            _APPLY,
            {
                "org": db.info.get(ORG_KEY) or "",
                "bypass": "on" if db.info.get(BYPASS_KEY) else "off",
            },
        )


async def bind_organization(db: AsyncSession, organization_id: UUID | str | None) -> None:
    """Limit this session to one organisation (or to none, with ``None``)."""
    db.info[ORG_KEY] = str(organization_id) if organization_id else None
    db.info[BYPASS_KEY] = False
    await _reapply(db)


async def bypass_scope(db: AsyncSession, enabled: bool = True) -> None:
    """Allow this session to see every organisation's rows. Keep it to trusted server code."""
    db.info[BYPASS_KEY] = enabled
    await _reapply(db)


def current_organization_id(db: AsyncSession) -> UUID | None:
    value = db.info.get(ORG_KEY)
    return UUID(value) if value else None


def use_application_role(engine: Engine, role: str) -> None:
    """Run queries as a non-superuser role, because superusers always bypass row-level security."""
    if not role:
        return
    if not role.replace("_", "").isalnum():
        raise ValueError("DB_SET_ROLE must be a plain role name")

    @event.listens_for(engine, "connect")
    def _set_role(dbapi_connection: Any, _record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute(f'SET ROLE "{role}"')
        cursor.close()
