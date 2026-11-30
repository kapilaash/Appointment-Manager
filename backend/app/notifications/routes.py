"""Staff notification bell, push devices and notification preferences."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_user_in_optional_organization
from app.core.config import settings
from app.db.session import get_db_session
from app.notifications.delivery import PREFERENCE_KINDS
from app.notifications.models import Notification, PushSubscription
from app.notifications.push import PushMessage, PushOutcome, push_enabled, send_push
from app.scheduling.booking_requests_routes import PushSubscriptionIn
from app.users.models import User

router = APIRouter(prefix="/api/v1/notifications", tags=["Notifications"])

# A person has at most this many devices; the oldest is replaced beyond it.
MAX_DEVICES_PER_PERSON = 10


def _notification_out(item: Notification) -> dict:
    return {
        "id": str(item.id),
        "kind": item.kind,
        "title": item.title,
        "body": item.body,
        "link": item.link,
        "created_at": item.created_at,
        "read_at": item.read_at,
    }


@router.get("")
async def list_notifications(
    before: datetime | None = None,
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    query = select(Notification).where(Notification.user_id == user.id)
    if before is not None:
        query = query.where(Notification.created_at < before)
    rows = (await db.scalars(query.order_by(Notification.created_at.desc()).limit(limit + 1))).all()
    items = [_notification_out(row) for row in rows[:limit]]
    return {
        "items": items,
        "next_before": items[-1]["created_at"] if len(rows) > limit else None,
    }


@router.get("/unread-count")
async def unread_count(
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> dict[str, int]:
    count = await db.scalar(
        select(func.count(Notification.id)).where(
            Notification.user_id == user.id, Notification.read_at.is_(None)
        )
    )
    return {"unread": int(count or 0)}


@router.post("/{notification_id}/read", status_code=204)
async def mark_read(
    notification_id: UUID,
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    await db.execute(
        update(Notification)
        .where(
            Notification.id == notification_id,
            Notification.user_id == user.id,
            Notification.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    await db.commit()


@router.post("/read-all", status_code=204)
async def mark_all_read(
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    await db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=datetime.now(UTC))
    )
    await db.commit()


# --- push devices


@router.get("/push/config")
async def push_config(_: User = Depends(get_user_in_optional_organization)) -> dict:
    return {
        "enabled": push_enabled(),
        "public_key": settings.VAPID_PUBLIC_KEY if push_enabled() else None,
        "email_enabled": settings.EMAIL_ENABLED,
    }


def _device_out(device: PushSubscription) -> dict:
    return {
        "id": str(device.id),
        "label": device.device_label or "Device",
        "created_at": device.created_at,
        "last_success_at": device.last_success_at,
        "failing": device.failure_count > 0,
        # Lets the browser recognise which entry is itself without exposing the full URL.
        "endpoint_hint": device.endpoint[-16:],
    }


def _device_label(request: Request) -> str:
    agent = request.headers.get("user-agent", "")
    system = next(
        (
            name
            for marker, name in (
                ("iPhone", "iPhone"),
                ("iPad", "iPad"),
                ("Android", "Android"),
                ("Windows", "Windows"),
                ("Mac OS X", "Mac"),
                ("Linux", "Linux"),
            )
            if marker in agent
        ),
        "Device",
    )
    browser = next(
        (
            name
            for marker, name in (
                ("Edg/", "Edge"),
                ("Firefox/", "Firefox"),
                ("Chrome/", "Chrome"),
                ("Safari/", "Safari"),
            )
            if marker in agent
        ),
        "browser",
    )
    return f"{browser} on {system}"


@router.get("/push/devices")
async def list_devices(
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> list[dict]:
    rows = (
        await db.scalars(
            select(PushSubscription)
            .where(PushSubscription.user_id == user.id)
            .order_by(PushSubscription.created_at.desc())
        )
    ).all()
    return [_device_out(row) for row in rows]


@router.post("/push/devices", status_code=201)
async def add_device(
    data: PushSubscriptionIn,
    request: Request,
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> dict:
    if not push_enabled():
        raise HTTPException(503, "Push notifications aren't set up on this server yet")
    await db.execute(
        insert(PushSubscription)
        .values(
            user_id=user.id,
            endpoint=data.endpoint,
            p256dh=data.keys.p256dh,
            auth=data.keys.auth,
            device_label=_device_label(request),
        )
        .on_conflict_do_update(
            index_elements=["endpoint"],
            # The device now belongs to whoever signed in on it last.
            set_={
                "user_id": user.id,
                "appointment_id": None,
                "p256dh": data.keys.p256dh,
                "auth": data.keys.auth,
                "device_label": _device_label(request),
                "failure_count": 0,
            },
        )
    )
    devices = (
        await db.scalars(
            select(PushSubscription)
            .where(PushSubscription.user_id == user.id)
            .order_by(PushSubscription.created_at.desc())
        )
    ).all()
    for old in devices[MAX_DEVICES_PER_PERSON:]:
        await db.delete(old)
    await db.commit()
    device = await db.scalar(
        select(PushSubscription).where(PushSubscription.endpoint == data.endpoint)
    )
    assert device is not None
    return _device_out(device)


@router.delete("/push/devices/{device_id}", status_code=204)
async def remove_device(
    device_id: UUID,
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> None:
    device = await db.scalar(
        select(PushSubscription).where(
            PushSubscription.id == device_id, PushSubscription.user_id == user.id
        )
    )
    if device is None:
        raise HTTPException(404, "Device not found")
    await db.delete(device)
    await db.commit()


@router.post("/push/test")
async def send_test_push(
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> dict[str, int]:
    """Send a test notification to every device of the signed-in person, right now."""
    if not push_enabled():
        raise HTTPException(503, "Push notifications aren't set up on this server yet")
    devices = (
        await db.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id))
    ).all()
    if not devices:
        raise HTTPException(409, "Turn on notifications on this device first")
    delivered = 0
    message = PushMessage(
        "Test notification", "Notifications are working on this device.", "/profile", "test"
    )
    for device in devices:
        outcome = await send_push(
            endpoint=device.endpoint, p256dh=device.p256dh, auth=device.auth, message=message
        )
        if outcome is PushOutcome.DELIVERED:
            delivered += 1
            device.last_success_at = datetime.now(UTC)
            device.failure_count = 0
        elif outcome is PushOutcome.GONE:
            await db.delete(device)
        else:
            device.failure_count += 1
    await db.commit()
    return {"devices": len(devices), "delivered": delivered}


# --- preferences


class PreferencesIn(BaseModel):
    booking_requests: bool = True
    change_requests: bool = True
    booking_updates: bool = True


@router.get("/preferences")
async def get_preferences(
    user: User = Depends(get_user_in_optional_organization),
) -> dict[str, bool]:
    prefs = user.notification_prefs or {}
    return {kind: bool(prefs.get(kind, True)) for kind in PREFERENCE_KINDS}


@router.put("/preferences")
async def set_preferences(
    data: PreferencesIn,
    user: User = Depends(get_user_in_optional_organization),
    db: AsyncSession = Depends(get_db_session),
) -> dict[str, bool]:
    user.notification_prefs = data.model_dump()
    await db.commit()
    return data.model_dump()
