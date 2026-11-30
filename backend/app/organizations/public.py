"""Public (signed-out) pages find their organisation by its web name, e.g. /thirumal-chess-academy/book."""

from fastapi import Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import get_db_session
from app.organizations.models import Organization, OrganizationStatus
from app.tenancy import bind_organization


async def public_organization(
    request: Request,
    organization: str | None = Query(default=None, max_length=40, pattern=r"^[a-z0-9-]+$"),
    db: AsyncSession = Depends(get_db_session),
) -> Organization:
    """The organisation named in ``?organization=<web name>``; only active ones take bookings.

    Requests without the parameter (older links such as /book-demo) use
    DEFAULT_ORGANIZATION_SLUG, the first organisation.
    """
    slug = organization or settings.DEFAULT_ORGANIZATION_SLUG
    found = await db.scalar(select(Organization).where(Organization.slug == slug)) if slug else None
    if found is None or found.status != OrganizationStatus.ACTIVE.value:
        raise HTTPException(404, "This booking page isn't available")
    await bind_organization(db, found.id)
    request.state.organization = found
    return found
