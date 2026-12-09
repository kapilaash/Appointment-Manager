"""In-app bell entries and Web Push, delivered at most once per (event, person or device)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.insights import activity
from app.notifications.models import Notification, PushSubscription
from app.notifications.push import PushMessage, PushOutcome, push_enabled, send_push
from app.scheduling.models import NotificationEvent
from app.tenancy import current_organization_id
from app.users.models import User

# Notification types people can switch off. Missing keys in User.notification_prefs mean "on".
BOOKING_REQUESTS = "booking_requests"
CHANGE_REQUESTS = "change_requests"
BOOKING_UPDATES = "booking_updates"
PREFERENCE_KINDS = (BOOKING_REQUESTS, CHANGE_REQUESTS, BOOKING_UPDATES)
# Account security notices always reach the account owner.
ACCOUNT = "account"


@dataclass(frozen=True)
class Alert:
    kind: str
    title: str
    body: str
    link: str


def wants(user: User, kind: str) -> bool:
    if kind not in PREFERENCE_KINDS:
        return True
    return bool((user.notification_prefs or {}).get(kind, True))


async def alert_users(
    db: Any,
    *,
    users: list[User],
    alert: Alert,
    event_key: str,
    event_type: str,
    subject: dict[str, Any],
) -> None:
    """Add a bell entry for each person and push it to their devices.

    ``subject`` names what the event is about (appointment_id, change_request_id or user_id)
    for the delivery log.
    """
    seen: set[Any] = set()
    for user in users:
        if user.id in seen or not wants(user, alert.kind):
            continue
        seen.add(user.id)
        await db.execute(
            insert(Notification)
            .values(
                user_id=user.id,
                event_key=event_key,
                kind=alert.kind,
                title=alert.title[:160],
                body=alert.body[:500],
                link=alert.link,
            )
            .on_conflict_do_nothing(index_elements=["user_id", "event_key"])
        )
        await db.commit()
        devices = (
            await db.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id))
        ).all()
        message = PushMessage(alert.title, alert.body, alert.link, tag=event_key)
        for device in devices:
            await push_once(
                db,
                device=device,
                message=message,
                event_key=event_key,
                event_type=event_type,
                subject=subject,
            )


async def push_to_booking_followers(
    db: Any, *, appointment_id: Any, message: PushMessage, event_key: str, event_type: str
) -> None:
    """Clients who asked to be told about their booking on this device."""
    devices = (
        await db.scalars(
            select(PushSubscription).where(PushSubscription.appointment_id == appointment_id)
        )
    ).all()
    for device in devices:
        await push_once(
            db,
            device=device,
            message=message,
            event_key=event_key,
            event_type=event_type,
            subject={"appointment_id": appointment_id},
        )


async def push_once(
    db: Any,
    *,
    device: PushSubscription,
    message: PushMessage,
    event_key: str,
    event_type: str,
    subject: dict[str, Any],
) -> PushOutcome | None:
    """Send one push per (event, device). Failures are recorded, never raised.

    A push is not retried: push services already hold messages for offline devices (TTL),
    and the bell keeps the record either way.
    """
    if not push_enabled():
        return None
    recipient = f"push:{device.id}"
    record = await db.scalar(
        select(NotificationEvent).where(
            NotificationEvent.event_key == event_key, NotificationEvent.recipient == recipient
        )
    )
    if record is not None:
        return None
    record = NotificationEvent(
        **subject,
        event_type=event_type,
        event_key=event_key,
        channel="push",
        recipient=recipient,
        delivery_status="attempting",
        attempt_count=1,
    )
    db.add(record)
    await db.commit()

    outcome = await send_push(
        endpoint=device.endpoint, p256dh=device.p256dh, auth=device.auth, message=message
    )
    delivered = outcome is PushOutcome.DELIVERED
    await activity.record_activity(
        db, activity.PUSH_SENT if delivered else activity.PUSH_FAILED, current_organization_id(db)
    )
    if delivered:
        record.delivery_status = "provider_accepted"
        device.last_success_at = datetime.now(UTC)
        device.failure_count = 0
    elif outcome is PushOutcome.GONE:
        record.delivery_status = "failed"
        record.last_error = "subscription_gone"
        await db.delete(device)
    else:
        record.delivery_status = "failed"
        record.last_error = "push_service_error"
        device.failure_count += 1
    await db.commit()
    return outcome
