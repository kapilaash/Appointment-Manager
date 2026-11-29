"""Web Push delivery (RFC 8030/8291/8292) through the browsers' free push services."""

import json
from dataclasses import dataclass
from enum import Enum

import structlog

from app.core.config import settings

logger = structlog.get_logger(__name__)

# How long a push service may keep trying to reach an offline device.
PUSH_TTL_SECONDS = 24 * 60 * 60


class PushOutcome(Enum):
    DELIVERED = "delivered"
    # The browser unsubscribed or the app was uninstalled: forget this device.
    GONE = "gone"
    # Temporary problem (push service down, rate limited); try again later.
    RETRY = "retry"


@dataclass(frozen=True)
class PushMessage:
    title: str
    body: str
    link: str = "/"
    # Notifications with the same tag replace each other instead of piling up.
    tag: str | None = None

    def to_json(self) -> str:
        return json.dumps(
            {"title": self.title, "body": self.body, "link": self.link, "tag": self.tag},
            separators=(",", ":"),
        )


def push_enabled() -> bool:
    return bool(settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY)


def _vapid_subject() -> str:
    subject = settings.VAPID_SUBJECT or settings.FRONTEND_URL
    return subject if subject.startswith(("https://", "mailto:")) else "https://localhost"


async def send_push(*, endpoint: str, p256dh: str, auth: str, message: PushMessage) -> PushOutcome:
    """Encrypt and send one notification. Never raises for delivery problems."""
    from aiohttp import ClientError
    from pywebpush import WebPushException, webpush_async

    try:
        await webpush_async(
            subscription_info={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
            data=message.to_json(),
            vapid_private_key=settings.VAPID_PRIVATE_KEY,
            vapid_claims={"sub": _vapid_subject()},
            ttl=PUSH_TTL_SECONDS,
            timeout=10,
            headers={"Urgency": "high"},
        )
    except WebPushException as exc:
        status = exc.status_code
        if status in (404, 410):
            return PushOutcome.GONE
        # Anything else (rate limits, outages, a VAPID misconfiguration) is counted against the
        # device; housekeeping drops devices that keep failing.
        logger.warning("push_delivery_failed", status=status)
        return PushOutcome.RETRY
    except (ClientError, TimeoutError, OSError) as exc:  # network problems
        logger.warning("push_delivery_error", error=type(exc).__name__)
        return PushOutcome.RETRY
    return PushOutcome.DELIVERED


def generate_vapid_keys() -> tuple[str, str]:
    """Return (public, private) keys in the base64url form browsers and pywebpush expect."""
    import base64

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    private_raw = key.private_numbers().private_value.to_bytes(32, "big")
    public_raw = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )

    def b64(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    return b64(public_raw), b64(private_raw)
