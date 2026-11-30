"""Sign in with Google (OpenID Connect authorization code flow with PKCE).

1. ``start``: remember a random state, nonce and PKCE verifier in Redis (10 minutes) and send
   the person to Google.
2. ``finish``: Google sends them back with a code; exchange it (with our client secret and the
   PKCE verifier) for an ID token straight from Google's token endpoint over TLS, then check the
   issuer, audience, expiry, nonce and that Google verified the email address.

Because the ID token comes directly from Google's token endpoint in an authenticated TLS
request, OpenID Connect Core §3.1.3.7 allows using it without re-checking its signature.
Setup: docs/setup-google-sign-in.md.
"""

import base64
import hashlib
import json
import secrets
import time
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import HTTPException

from app.core.config import settings

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
STATE_TTL_SECONDS = 10 * 60
_STATE_PREFIX = "google-oauth:"


def google_enabled() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def redirect_uri() -> str:
    return f"{settings.FRONTEND_URL.rstrip('/')}/api/v1/auth/google/callback"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


async def start(redis: Any, *, intent: str, invitation: str | None = None) -> str:
    """Return Google's sign-in address for this attempt."""
    if not google_enabled():
        raise HTTPException(503, "Google sign-in isn't set up on this server yet")
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    await redis.setex(
        f"{_STATE_PREFIX}{state}",
        STATE_TTL_SECONDS,
        json.dumps(
            {"nonce": nonce, "verifier": verifier, "intent": intent, "invitation": invitation}
        ),
    )
    challenge = _b64url(hashlib.sha256(verifier.encode()).digest())
    return f"{AUTHORIZE_URL}?" + urlencode(
        {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": redirect_uri(),
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )


def _claims(id_token: str) -> dict[str, Any]:
    try:
        payload = id_token.split(".")[1]
        padded = payload + "=" * (-len(payload) % 4)
        return dict(json.loads(base64.urlsafe_b64decode(padded)))
    except (IndexError, ValueError) as exc:
        raise HTTPException(400, "Google sign-in failed. Please try again.") from exc


async def exchange_code(code: str, verifier: str) -> str:
    """Swap the one-time code for an ID token (separate so tests can replace it)."""
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.post(
            TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
                "code_verifier": verifier,
            },
        )
    if response.status_code != 200 or "id_token" not in response.json():
        raise HTTPException(400, "Google sign-in failed. Please try again.")
    return str(response.json()["id_token"])


async def finish(redis: Any, *, code: str, state: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return (verified Google identity, the stored attempt). Raises 400 on any problem."""
    raw = await redis.getdel(f"{_STATE_PREFIX}{state}")
    if not raw:
        raise HTTPException(400, "This Google sign-in expired. Please start again.")
    attempt = json.loads(raw)
    claims = _claims(await exchange_code(code, attempt["verifier"]))
    problems = [
        claims.get("iss") not in ISSUERS,
        claims.get("aud") != settings.GOOGLE_CLIENT_ID,
        int(claims.get("exp", 0)) < time.time(),
        claims.get("nonce") != attempt["nonce"],
        not claims.get("email") or claims.get("email_verified") not in (True, "true"),
        not claims.get("sub"),
    ]
    if any(problems):
        raise HTTPException(400, "Google couldn't confirm this account. Please try again.")
    identity = {
        "sub": str(claims["sub"]),
        "email": str(claims["email"]).strip().lower(),
        "name": str(claims.get("name") or "").strip(),
    }
    return identity, attempt
