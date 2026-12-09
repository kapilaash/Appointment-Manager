"""Shared fixtures for tests that need real PostgreSQL (and, for some, Redis).

Set TEST_DATABASE_URL to a database whose name ends with ``_test``; those tests are
skipped otherwise. Each test module gets a freshly created schema.
"""

import os
from collections.abc import AsyncIterator

# Tests never touch the development Redis data: use a dedicated database number.
# Set before any app module reads settings.
os.environ["REDIS_URL"] = os.environ.get("TEST_REDIS_URL", "redis://127.0.0.1:6379/15")

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Register every model on Base.metadata so create_all builds the full schema.
from app.auth import models as _auth_models  # noqa: F401
from app.calendar_sync import models as _calendar_models  # noqa: F401
from app.custom_fields import models as _custom_field_models  # noqa: F401
from app.db.base import Base
from app.db.rls import APP_ROLE, policy_statements, role_statements
from app.insights import models as _insights_models  # noqa: F401
from app.notifications import models as _notification_models  # noqa: F401
from app.organizations import models as _organization_models  # noqa: F401
from app.scheduling import models as _scheduling_models  # noqa: F401
from app.tenancy import use_application_role
from app.users import models as _user_models  # noqa: F401


@pytest.fixture(scope="module")
def database_url() -> str:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is not configured")
    if not (make_url(url).database or "").endswith("_test"):
        pytest.fail("Refusing to modify a database whose name does not end with _test")
    sync_engine = create_engine(make_url(url).set(drivername="postgresql+psycopg"))
    with sync_engine.begin() as connection:
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS btree_gist"))
    Base.metadata.drop_all(sync_engine)
    Base.metadata.create_all(sync_engine)
    with sync_engine.begin() as connection:
        connection.execute(
            text("""
            ALTER TABLE appointments ADD CONSTRAINT ex_appointments_instructor_occupied
            EXCLUDE USING gist (
                instructor_id WITH =,
                tstzrange(occupied_from, occupied_until, '[)') WITH &&
            ) WHERE (status IN ('confirmed', 'requested'))
        """)
        )
        # The real isolation rules, with the app querying as a non-superuser (superusers
        # would bypass row-level security).
        for statement in [*role_statements(), *policy_statements()]:
            connection.execute(text(statement))
    yield url
    Base.metadata.drop_all(sync_engine)
    sync_engine.dispose()


@pytest.fixture
async def sessions(database_url: str) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine(make_url(database_url).set(drivername="postgresql+asyncpg"))
    use_application_role(engine.sync_engine, APP_ROLE)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    yield maker
    await engine.dispose()
