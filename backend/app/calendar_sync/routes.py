"""Connecting a person's Google Calendar (from their profile)."""

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_authenticated_user
from app.auth.session_store import get_redis_client
from app.calendar_sync import google_calendar as gcal
from app.core.config import settings
from app.db.session import get_db_session
from app.users.models import User

router = APIRouter(prefix="/api/v1/calendar/google", tags=["Calendar sync"])
Db = Depends(get_db_session)
Person = Depends(get_authenticated_user)


@router.get("")
async def calendar_status(user: User = Person, db: AsyncSession = Db) -> dict:
    connection = await gcal.connection_for(db, user.id)
    return {
        "available": gcal.enabled(),
        "connected": connection is not None,
        "account_email": connection.account_email if connection else None,
        "last_synced_at": connection.last_synced_at if connection else None,
        "problem": connection.last_error if connection else None,
    }


@router.post("/connect")
async def start_connection(user: User = Person) -> dict[str, str]:
    if not gcal.enabled():
        raise HTTPException(503, "Google Calendar isn't set up on this server yet.")
    return {"url": await gcal.connect_url(get_redis_client(), user.id)}


@router.get("/callback")
async def finish_connection(
    code: str | None = Query(default=None, max_length=2000),
    state: str | None = Query(default=None, max_length=200),
    error: str | None = Query(default=None, max_length=200),
    user: User = Person,
    db: AsyncSession = Db,
) -> RedirectResponse:
    profile = f"{settings.FRONTEND_URL.rstrip('/')}/profile"
    if error or not code or not state:
        return RedirectResponse(f"{profile}?calendar=cancelled#calendar", status_code=303)
    try:
        await gcal.finish_connect(get_redis_client(), db, code=code, state=state, user_id=user.id)
    except gcal.CalendarError:
        return RedirectResponse(f"{profile}?calendar=failed#calendar", status_code=303)
    return RedirectResponse(f"{profile}?calendar=connected#calendar", status_code=303)


@router.delete("", status_code=204)
async def disconnect_calendar(user: User = Person, db: AsyncSession = Db) -> None:
    await gcal.disconnect(get_redis_client(), db, user.id)
