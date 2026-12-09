"""Count platform activity (bookings, emails, push) for the owner's Insights.

``record_activity`` adds to the count inside the caller's transaction, so the count commits
together with the work it describes (exactly once, even when a job is retried).
``count_now`` is for work that has already happened outside a transaction (an email sent
during a request); it commits straight away and never raises, because statistics must not
break the app.
"""

from datetime import UTC, date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

import structlog
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.insights.models import ActivityCount

logger = structlog.get_logger(__name__)

# Booking lifecycle: the outbox event types are used as the metric names.
BOOKING_CREATED = "booking.created"  # made by staff, confirmed at once
BOOKING_REQUESTED = "booking.requested"  # a client's request on the public page
BOOKING_CONFIRMED = "booking.confirmed"  # a client's request accepted by an admin
BOOKING_DECLINED = "booking.declined"
BOOKING_EXPIRED = "booking.expired"
BOOKING_CANCELLED = "booking.cancelled"
BOOKING_RESCHEDULED = "booking.rescheduled"
BOOKING_ATTENDED = "booking.attended"  # marked by staff after it ended
BOOKING_NO_SHOW = "booking.no_show"
BOOKING_METRICS = frozenset(
    {
        BOOKING_CREATED,
        BOOKING_REQUESTED,
        BOOKING_CONFIRMED,
        BOOKING_DECLINED,
        BOOKING_EXPIRED,
        BOOKING_CANCELLED,
        BOOKING_RESCHEDULED,
        BOOKING_ATTENDED,
        BOOKING_NO_SHOW,
    }
)
EMAIL_SENT = "email.sent"
EMAIL_FAILED = "email.failed"
PUSH_SENT = "push.sent"
PUSH_FAILED = "push.failed"
ALL_METRICS = (*sorted(BOOKING_METRICS), EMAIL_SENT, EMAIL_FAILED, PUSH_SENT, PUSH_FAILED)


def platform_today(now: datetime | None = None) -> date:
    """Today's date in the platform owner's time zone (days in Insights follow it)."""
    return (now or datetime.now(UTC)).astimezone(ZoneInfo(settings.PLATFORM_TIMEZONE)).date()


async def record_activity(
    db: AsyncSession,
    metric: str,
    organization_id: UUID | None,
    amount: int = 1,
    *,
    day: date | None = None,
) -> None:
    """Add to today's count, in the caller's transaction (commits with it)."""
    if amount == 0:
        return  # (Negative amounts correct an earlier count, e.g. attendance re-marked.)
    statement = insert(ActivityCount).values(
        day=day or platform_today(),
        organization_id=organization_id,
        metric=metric,
        count=amount,
    )
    await db.execute(
        statement.on_conflict_do_update(
            index_elements=["day", "organization_id", "metric"],
            set_={"count": ActivityCount.count + statement.excluded.count},
        )
    )


async def count_now(db: AsyncSession, metric: str, organization_id: UUID | None = None) -> None:
    """Count and commit at once (for work already committed); failures are only logged."""
    try:
        await record_activity(db, metric, organization_id)
        await db.commit()
    except Exception as exc:  # noqa: BLE001 - statistics must never break the app.
        await db.rollback()
        logger.warning("activity_count_failed", metric=metric, error_type=type(exc).__name__)
