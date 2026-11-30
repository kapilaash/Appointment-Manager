"""Razorpay subscriptions: create, verify payments, cancel, and check webhook signatures.

Payments run in Razorpay's own checkout window; card and UPI details never reach this server.
The server trusts a payment only after checking Razorpay's HMAC-SHA256 signatures:

- checkout result: HMAC(key_secret, f"{payment_id}|{subscription_id}")
- webhooks: HMAC(webhook_secret, raw request body)

Setup: docs/setup-razorpay.md.
"""

import hashlib
import hmac
from typing import Any

import httpx
from fastapi import HTTPException

from app.core.config import settings

API = "https://api.razorpay.com/v1"


def razorpay_enabled() -> bool:
    return bool(settings.RAZORPAY_KEY_ID and settings.RAZORPAY_KEY_SECRET)


def _sign(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def payment_signature_valid(payment_id: str, subscription_id: str, signature: str) -> bool:
    expected = _sign(settings.RAZORPAY_KEY_SECRET, f"{payment_id}|{subscription_id}".encode())
    return hmac.compare_digest(expected, signature)


def webhook_signature_valid(body: bytes, signature: str) -> bool:
    if not settings.RAZORPAY_WEBHOOK_SECRET:
        return False
    return hmac.compare_digest(_sign(settings.RAZORPAY_WEBHOOK_SECRET, body), signature)


async def _call(method: str, path: str, json: dict[str, Any] | None = None) -> dict[str, Any]:
    if not razorpay_enabled():
        raise HTTPException(503, "Online payment isn't set up yet")
    async with httpx.AsyncClient(
        base_url=API,
        auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
        timeout=15,
    ) as client:
        response = await client.request(method, path, json=json)
    if response.status_code >= 400:
        raise HTTPException(502, "The payment service didn't accept the request. Try again later.")
    return dict(response.json())


async def create_subscription(
    *, razorpay_plan_id: str, organization_id: str, plan_code: str, total_count: int = 120
) -> dict[str, Any]:
    """A monthly subscription the customer authorises in Razorpay Checkout."""
    return await _call(
        "POST",
        "/subscriptions",
        {
            "plan_id": razorpay_plan_id,
            "total_count": total_count,
            "customer_notify": 1,
            "notes": {"organization_id": organization_id, "plan_code": plan_code},
        },
    )


async def cancel_subscription(subscription_id: str) -> dict[str, Any]:
    """Stop renewing at the end of the period that has been paid for."""
    return await _call(
        "POST", f"/subscriptions/{subscription_id}/cancel", {"cancel_at_cycle_end": 1}
    )
