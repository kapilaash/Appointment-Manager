"""Google Calendar: connect (OAuth with PKCE), mirror bookings as events, and read busy times.

Everything here is best effort: if Google is unreachable or the person revoked access,
bookings still work; the person sees a "reconnect" note on their profile.
"""

import base64
import hashlib
import json
import secrets
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlencode
from uuid import UUID

import httpx
import structlog
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.calendar_sync.models import CalendarConnection, CalendarEventLink
from app.core.config import settings

logger = structlog.get_logger(__name__)

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/calendar/v3"
SCOPES = "openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy"
STATE_TTL = 600
BUSY_TTL = 300


class CalendarError(Exception):
    """Google refused or couldn't be reached; the message is safe to show."""


def enabled() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def redirect_uri() -> str:
    return f"{settings.FRONTEND_URL.rstrip('/')}/api/v1/calendar/google/callback"


def _fernet() -> Fernet:
    key = hashlib.sha256(f"calendar-token-encryption:{settings.SECRET_KEY}".encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(token: str) -> str:
    return _fernet().encrypt(token.encode()).decode()


def decrypt(token: str) -> str | None:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        return None


def _client() -> httpx.AsyncClient:
    # A function so tests can swap in a fake transport.
    return httpx.AsyncClient(timeout=10)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


async def connect_url(redis: Any, user_id: UUID) -> str:
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    await redis.set(
        f"gcal:state:{state}",
        json.dumps({"user_id": str(user_id), "verifier": verifier}),
        ex=STATE_TTL,
    )
    challenge = _b64url(hashlib.sha256(verifier.encode()).digest())
    return f"{AUTH_URL}?" + urlencode(
        {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": redirect_uri(),
            "response_type": "code",
            "scope": SCOPES,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            # A refresh token, so bookings sync while the person is away.
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
        }
    )


def _email_from_id_token(id_token: str | None) -> str | None:
    if not id_token:
        return None
    try:
        payload = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError):
        return None
    return claims.get("email") if claims.get("email_verified") else None


async def finish_connect(
    redis: Any, db: AsyncSession, *, code: str, state: str, user_id: UUID
) -> CalendarConnection:
    raw = await redis.getdel(f"gcal:state:{state}")
    stored = json.loads(raw) if raw else None
    if not stored or stored["user_id"] != str(user_id):
        raise CalendarError("This connection link expired. Please try again.")
    async with _client() as client:
        response = await client.post(
            TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
                "code_verifier": stored["verifier"],
            },
        )
    if response.status_code != 200:
        raise CalendarError("Google didn't accept the connection. Please try again.")
    tokens = response.json()
    refresh = tokens.get("refresh_token")
    granted = set((tokens.get("scope") or "").split())
    if not refresh or "https://www.googleapis.com/auth/calendar.events" not in granted:
        raise CalendarError("Please allow access to your calendar events to connect it.")
    connection = await db.scalar(
        select(CalendarConnection).where(CalendarConnection.user_id == user_id)
    )
    if connection is None:
        connection = CalendarConnection(user_id=user_id, refresh_token_encrypted="")
        db.add(connection)
    connection.refresh_token_encrypted = encrypt(refresh)
    connection.account_email = _email_from_id_token(tokens.get("id_token"))
    connection.last_error = None
    await db.commit()
    if tokens.get("access_token"):
        await redis.set(
            f"gcal:token:{user_id}",
            tokens["access_token"],
            ex=max(60, int(tokens.get("expires_in", 3600)) - 60),
        )
    return connection


async def _access_token(redis: Any, db: AsyncSession, connection: CalendarConnection) -> str:
    cached = await redis.get(f"gcal:token:{connection.user_id}")
    if cached:
        return cached.decode() if isinstance(cached, bytes) else str(cached)
    refresh = decrypt(connection.refresh_token_encrypted)
    if not refresh:
        raise CalendarError("Please reconnect your Google Calendar.")
    async with _client() as client:
        response = await client.post(
            TOKEN_URL,
            data={
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "refresh_token": refresh,
                "grant_type": "refresh_token",
            },
        )
    if response.status_code != 200:
        connection.last_error = "Google stopped accepting the connection. Please reconnect."
        await db.commit()
        raise CalendarError(connection.last_error)
    data = response.json()
    await redis.set(
        f"gcal:token:{connection.user_id}",
        data["access_token"],
        ex=max(60, int(data.get("expires_in", 3600)) - 60),
    )
    return str(data["access_token"])


async def connection_for(db: AsyncSession, user_id: UUID | None) -> CalendarConnection | None:
    if user_id is None or not enabled():
        return None
    return await db.scalar(select(CalendarConnection).where(CalendarConnection.user_id == user_id))


async def mirror_booking(
    redis: Any,
    db: AsyncSession,
    connection: CalendarConnection,
    *,
    appointment_id: UUID,
    summary: str,
    description: str,
    starts_at: datetime,
    ends_at: datetime,
    tentative: bool,
    remove: bool,
) -> None:
    """Create, update or delete the Google event that mirrors one booking."""
    token = await _access_token(redis, db, connection)
    headers = {"Authorization": f"Bearer {token}"}
    link = await db.scalar(
        select(CalendarEventLink).where(
            CalendarEventLink.appointment_id == appointment_id,
            CalendarEventLink.user_id == connection.user_id,
        )
    )
    base = f"{API}/calendars/{connection.calendar_id}/events"
    async with _client() as client:
        if remove:
            if link:
                response = await client.delete(f"{base}/{link.event_id}", headers=headers)
                if response.status_code not in (200, 204, 404, 410):
                    raise CalendarError("The event couldn't be removed from Google Calendar.")
                await db.delete(link)
        else:
            body = {
                "summary": summary,
                "description": description,
                "start": {"dateTime": starts_at.astimezone(UTC).isoformat()},
                "end": {"dateTime": ends_at.astimezone(UTC).isoformat()},
                "status": "tentative" if tentative else "confirmed",
                # The booking app sends its own reminders.
                "reminders": {"useDefault": True},
                "source": {"title": settings.PRODUCT_NAME, "url": settings.FRONTEND_URL},
            }
            if link:
                response = await client.patch(f"{base}/{link.event_id}", headers=headers, json=body)
                if response.status_code in (404, 410):
                    link = None  # deleted in Google: create it again
            if link is None:
                response = await client.post(base, headers=headers, json=body)
                if response.status_code not in (200, 201):
                    raise CalendarError("The event couldn't be added to Google Calendar.")
                db.add(
                    CalendarEventLink(
                        appointment_id=appointment_id,
                        user_id=connection.user_id,
                        event_id=response.json()["id"],
                    )
                )
            elif response.status_code != 200:
                raise CalendarError("The event couldn't be updated in Google Calendar.")
    connection.last_synced_at = datetime.now(UTC)
    connection.last_error = None
    await db.commit()


async def busy_times(
    redis: Any, db: AsyncSession, connection: CalendarConnection, start: datetime, end: datetime
) -> list[tuple[datetime, datetime]]:
    """Busy periods from the person's Google Calendar (cached for a few minutes)."""
    key = f"gcal:busy:{connection.user_id}:{int(start.timestamp())}:{int(end.timestamp())}"
    cached = await redis.get(key)
    if cached:
        periods = json.loads(cached)
    else:
        token = await _access_token(redis, db, connection)
        async with _client() as client:
            response = await client.post(
                f"{API}/freeBusy",
                headers={"Authorization": f"Bearer {token}"},
                json={
                    "timeMin": start.astimezone(UTC).isoformat(),
                    "timeMax": end.astimezone(UTC).isoformat(),
                    "items": [{"id": connection.calendar_id}],
                },
            )
        if response.status_code != 200:
            raise CalendarError("Busy times couldn't be read from Google Calendar.")
        calendars = response.json().get("calendars", {})
        periods = calendars.get(connection.calendar_id, {}).get("busy", [])
        await redis.set(key, json.dumps(periods), ex=BUSY_TTL)
    return [
        (
            datetime.fromisoformat(period["start"]),
            datetime.fromisoformat(period["end"]),
        )
        for period in periods
    ]


async def disconnect(redis: Any, db: AsyncSession, user_id: UUID) -> None:
    connection = await db.scalar(
        select(CalendarConnection).where(CalendarConnection.user_id == user_id)
    )
    if connection is None:
        return
    refresh = decrypt(connection.refresh_token_encrypted)
    if refresh:
        try:
            async with _client() as client:
                await client.post(REVOKE_URL, params={"token": refresh})
        except httpx.HTTPError:
            logger.warning("calendar_revoke_failed")
    await db.execute(delete(CalendarEventLink).where(CalendarEventLink.user_id == user_id))
    await db.delete(connection)
    await db.commit()
    await redis.delete(f"gcal:token:{user_id}")
