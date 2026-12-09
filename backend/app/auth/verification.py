"""Proving someone owns an email address, before they register.

Two ways (docs/multi-organisation-design.md): Google sign-in, or a 6-digit code emailed to them.
Either one ends with a short-lived *verified-email ticket* that registration requires.

Codes are stored only as keyed hashes in Redis, expire after 10 minutes, allow 5 guesses, and
sending is rate limited per address and per network address.
"""

import hashlib
import hmac
import json
import secrets
from typing import Any

from fastapi import HTTPException

from app.core.config import settings

CODE_TTL_SECONDS = 10 * 60
CODE_MAX_ATTEMPTS = 5
TICKET_TTL_SECONDS = 30 * 60
SENDS_PER_EMAIL_PER_HOUR = 5
SENDS_PER_IP_PER_HOUR = 20

_CODE_PREFIX = "verify-code:"
_TICKET_PREFIX = "verified-email:"
_SEND_PREFIX = "verify-send:"


def _digest(value: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), value.encode(), hashlib.sha256).hexdigest()


def _email_key(email: str) -> str:
    return _digest(email.strip().lower())


async def _within_limit(redis: Any, key: str, limit: int) -> bool:
    count = await redis.incr(key)
    if count == 1:
        await redis.expire(key, 3600)
    return int(count) <= limit


async def create_code(redis: Any, email: str, client_ip: str) -> str:
    """A new code for this address (replacing any earlier one). Raises 429 when rate limited."""
    if not await _within_limit(
        redis, f"{_SEND_PREFIX}ip:{_digest(client_ip)}", SENDS_PER_IP_PER_HOUR
    ) or not await _within_limit(
        redis, f"{_SEND_PREFIX}email:{_email_key(email)}", SENDS_PER_EMAIL_PER_HOUR
    ):
        raise HTTPException(429, "Too many codes requested. Wait a little and try again.")
    code = f"{secrets.randbelow(1_000_000):06d}"
    await redis.setex(
        f"{_CODE_PREFIX}{_email_key(email)}",
        CODE_TTL_SECONDS,
        json.dumps({"code": _digest(code), "attempts": 0}),
    )
    return code


async def check_code(redis: Any, email: str, code: str) -> bool:
    """True once for the right code; wrong guesses count, and the code is gone after 5."""
    key = f"{_CODE_PREFIX}{_email_key(email)}"
    raw = await redis.get(key)
    if not raw:
        return False
    state = json.loads(raw)
    if hmac.compare_digest(state["code"], _digest(code.strip())):
        await redis.delete(key)
        return True
    state["attempts"] += 1
    if state["attempts"] >= CODE_MAX_ATTEMPTS:
        await redis.delete(key)
    else:
        await redis.set(key, json.dumps(state), keepttl=True)
    return False


async def issue_ticket(redis: Any, email: str, **identity: Any) -> str:
    """A one-time proof that ``email`` is verified (optionally with Google identity details)."""
    ticket = secrets.token_urlsafe(32)
    await redis.setex(
        f"{_TICKET_PREFIX}{_digest(ticket)}",
        TICKET_TTL_SECONDS,
        json.dumps({"email": email.strip().lower(), **identity}),
    )
    return ticket


async def peek_ticket(redis: Any, ticket: str) -> dict[str, Any] | None:
    raw = await redis.get(f"{_TICKET_PREFIX}{_digest(ticket)}")
    return json.loads(raw) if raw else None


async def use_ticket(redis: Any, ticket: str) -> dict[str, Any] | None:
    """Consume the ticket (it works once)."""
    key = f"{_TICKET_PREFIX}{_digest(ticket)}"
    raw = await redis.getdel(key)
    return json.loads(raw) if raw else None


def code_email(code: str) -> tuple[str, str]:
    return (
        f"Your {settings.PRODUCT_NAME} code: {code}",
        (
            f"Your verification code is {code}\n\n"
            "Enter it on the registration page within 10 minutes.\n"
            "If you didn't ask for this, you can ignore this email: nothing happens without "
            "the code.\n\n"
            f"{settings.PRODUCT_NAME}"
        ),
    )
