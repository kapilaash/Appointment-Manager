"""Owner Insights: how the whole platform and each organisation are doing.

Counts only. The platform owner never sees an organisation's clients, phone numbers or
booking details here, just how many there are.
"""

import csv
import io
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import Date, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_platform_owner
from app.core.config import settings
from app.db.session import get_db_session
from app.insights import activity
from app.insights.models import ActivityCount
from app.organizations.models import Membership, Organization, OrganizationStatus, Plan
from app.scheduling.models import Appointment, Student
from app.users.models import User

router = APIRouter(prefix="/api/v1/platform/insights", tags=["Platform owner"])
Owner = Depends(require_platform_owner)
Db = Depends(get_db_session)

PERIODS = (7, 30, 90, 365)
Days = Query(default=30, description="Length of the period in days: 7, 30, 90 or 365")


def _period(days: int) -> tuple[date, date, date, date]:
    """(start, end, previous start, previous end); both periods include their last day."""
    if days not in PERIODS:
        raise HTTPException(422, f"Choose one of {', '.join(map(str, PERIODS))} days")
    end = activity.platform_today()
    start = end - timedelta(days=days - 1)
    return start, end, start - timedelta(days=days), start - timedelta(days=1)


def _empty() -> dict[str, int]:
    return dict.fromkeys(activity.ALL_METRICS, 0)


async def _sums(
    db: AsyncSession,
    start: date | None,
    end: date | None,
    organization_id: UUID | None = None,
) -> dict[str, int]:
    query = select(ActivityCount.metric, func.sum(ActivityCount.count)).group_by(
        ActivityCount.metric
    )
    if start:
        query = query.where(ActivityCount.day >= start)
    if end:
        query = query.where(ActivityCount.day <= end)
    if organization_id:
        query = query.where(ActivityCount.organization_id == organization_id)
    totals = _empty()
    for metric, total in (await db.execute(query)).all():
        if metric in totals:
            totals[metric] = int(total or 0)
    return totals


async def _metrics(
    db: AsyncSession, days: int, organization_id: UUID | None = None
) -> dict[str, dict[str, int]]:
    start, end, previous_start, previous_end = _period(days)
    current = await _sums(db, start, end, organization_id)
    previous = await _sums(db, previous_start, previous_end, organization_id)
    all_time = await _sums(db, None, None, organization_id)
    return {
        metric: {
            "current": current[metric],
            "previous": previous[metric],
            "all_time": all_time[metric],
        }
        for metric in activity.ALL_METRICS
    }


SERIES = {
    "bookings_made": (activity.BOOKING_CREATED, activity.BOOKING_REQUESTED),
    "cancelled": (activity.BOOKING_CANCELLED,),
    "rescheduled": (activity.BOOKING_RESCHEDULED,),
    "emails_sent": (activity.EMAIL_SENT,),
}


async def _series(db: AsyncSession, days: int, organization_id: UUID | None = None) -> dict:
    """Per day (up to 90 days) or per month (a year), with empty days filled in."""
    start, end, _, _ = _period(days)
    monthly = days > 90
    bucket = (
        cast(func.date_trunc("month", ActivityCount.day), Date) if monthly else ActivityCount.day
    )
    query = (
        select(bucket, ActivityCount.metric, func.sum(ActivityCount.count))
        .where(ActivityCount.day >= start, ActivityCount.day <= end)
        .group_by(bucket, ActivityCount.metric)
    )
    if organization_id:
        query = query.where(ActivityCount.organization_id == organization_id)
    found: dict[tuple[date, str], int] = {
        (day, metric): int(total or 0) for day, metric, total in (await db.execute(query)).all()
    }
    points = []
    cursor = start.replace(day=1) if monthly else start
    while cursor <= end:
        point: dict[str, Any] = {"start": cursor.isoformat()}
        for name, metrics in SERIES.items():
            point[name] = sum(found.get((cursor, metric), 0) for metric in metrics)
        points.append(point)
        if monthly:
            cursor = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
        else:
            cursor += timedelta(days=1)
    return {"granularity": "month" if monthly else "day", "points": points}


async def _people(
    db: AsyncSession, organization_ids: list[UUID] | None = None
) -> dict[UUID, dict[str, Any]]:
    """Admins, coaches, clients, bookings and last booking per organisation."""
    people: dict[UUID, dict[str, Any]] = {}

    def row(oid: UUID) -> dict[str, Any]:
        return people.setdefault(
            oid,
            {"admins": 0, "coaches": 0, "clients": 0, "bookings": 0, "last_booking_at": None},
        )

    memberships = (
        select(Membership.organization_id, Membership.role, func.count())
        .where(Membership.is_active.is_(True))
        .group_by(Membership.organization_id, Membership.role)
    )
    clients = select(Student.organization_id, func.count()).group_by(Student.organization_id)
    bookings = select(
        Appointment.organization_id, func.count(), func.max(Appointment.created_at)
    ).group_by(Appointment.organization_id)
    if organization_ids is not None:
        memberships = memberships.where(Membership.organization_id.in_(organization_ids))
        clients = clients.where(Student.organization_id.in_(organization_ids))
        bookings = bookings.where(Appointment.organization_id.in_(organization_ids))
    for oid, role, total in (await db.execute(memberships)).all():
        row(oid)["admins" if role == "admin" else "coaches"] = total
    for oid, total in (await db.execute(clients)).all():
        row(oid)["clients"] = total
    for oid, total, last in (await db.execute(bookings)).all():
        row(oid)["bookings"] = total
        row(oid)["last_booking_at"] = last
    return people


@router.get("")
async def platform_insights(days: int = Days, _: User = Owner, db: AsyncSession = Db) -> dict:
    start, end, _previous_start, _previous_end = _period(days)
    by_status = dict(
        (
            await db.execute(
                select(Organization.status, func.count()).group_by(Organization.status)
            )
        ).all()
    )
    people = await _people(db)
    first_day = await db.scalar(select(func.min(ActivityCount.day)))
    emails_today = await db.scalar(
        select(func.coalesce(func.sum(ActivityCount.count), 0)).where(
            ActivityCount.day == end, ActivityCount.metric == activity.EMAIL_SENT
        )
    )
    return {
        "period": {
            "days": days,
            "start": start.isoformat(),
            "end": end.isoformat(),
            "timezone": settings.PLATFORM_TIMEZONE,
        },
        "counting_since": first_day.isoformat() if first_day else None,
        "organizations": {
            status.value: by_status.get(status.value, 0) for status in OrganizationStatus
        },
        "people": {
            "accounts": await db.scalar(select(func.count()).select_from(User)),
            "admins": sum(item["admins"] for item in people.values()),
            "coaches": sum(item["coaches"] for item in people.values()),
            "clients": sum(item["clients"] for item in people.values()),
        },
        "bookings_now": {
            "total": sum(item["bookings"] for item in people.values()),
            "waiting_for_approval": await db.scalar(
                select(func.count())
                .select_from(Appointment)
                .where(Appointment.status == "requested")
            ),
            "upcoming": await db.scalar(
                select(func.count())
                .select_from(Appointment)
                .where(Appointment.status == "confirmed", Appointment.starts_at >= func.now())
            ),
        },
        "email": {"today": int(emails_today or 0), "daily_limit": settings.EMAIL_DAILY_LIMIT},
        "metrics": await _metrics(db, days),
        "series": await _series(db, days),
    }


async def _organization_rows(db: AsyncSession, days: int) -> list[dict[str, Any]]:
    start, end, _, _ = _period(days)
    organizations = (
        await db.execute(
            select(Organization, Plan.name)
            .join(Plan, Plan.id == Organization.plan_id)
            .order_by(Organization.name)
        )
    ).all()
    people = await _people(db)
    period: dict[UUID, dict[str, int]] = {}
    for oid, metric, total in (
        await db.execute(
            select(
                ActivityCount.organization_id, ActivityCount.metric, func.sum(ActivityCount.count)
            )
            .where(ActivityCount.day >= start, ActivityCount.day <= end)
            .group_by(ActivityCount.organization_id, ActivityCount.metric)
        )
    ).all():
        if oid is not None and metric in activity.ALL_METRICS:
            period.setdefault(oid, _empty())[metric] = int(total or 0)
    rows = []
    for organization, plan_name in organizations:
        counts = people.get(organization.id) or {
            "admins": 0,
            "coaches": 0,
            "clients": 0,
            "bookings": 0,
            "last_booking_at": None,
        }
        rows.append(
            {
                "id": str(organization.id),
                "name": organization.name,
                "slug": organization.slug,
                "status": organization.status,
                "plan": plan_name,
                "created_at": organization.created_at,
                **counts,
                "period": period.get(organization.id, _empty()),
            }
        )
    return rows


@router.get("/organizations")
async def organization_insights(
    days: int = Days, _: User = Owner, db: AsyncSession = Db
) -> list[dict]:
    return await _organization_rows(db, days)


CSV_COLUMNS = [
    ("Organisation", lambda row: row["name"]),
    ("Web name", lambda row: row["slug"]),
    ("Status", lambda row: row["status"]),
    ("Plan", lambda row: row["plan"]),
    ("Registered", lambda row: row["created_at"].date().isoformat()),
    ("Admins", lambda row: row["admins"]),
    ("Coaches", lambda row: row["coaches"]),
    ("Clients", lambda row: row["clients"]),
    ("Bookings (all time)", lambda row: row["bookings"]),
    (
        "Last booking",
        lambda row: row["last_booking_at"].date().isoformat() if row["last_booking_at"] else "",
    ),
    (
        "Bookings made",
        lambda row: (
            row["period"][activity.BOOKING_CREATED] + row["period"][activity.BOOKING_REQUESTED]
        ),
    ),
    ("Client requests", lambda row: row["period"][activity.BOOKING_REQUESTED]),
    ("Requests confirmed", lambda row: row["period"][activity.BOOKING_CONFIRMED]),
    ("Requests declined", lambda row: row["period"][activity.BOOKING_DECLINED]),
    ("Requests expired", lambda row: row["period"][activity.BOOKING_EXPIRED]),
    ("Cancelled", lambda row: row["period"][activity.BOOKING_CANCELLED]),
    ("Rescheduled", lambda row: row["period"][activity.BOOKING_RESCHEDULED]),
    ("Emails sent", lambda row: row["period"][activity.EMAIL_SENT]),
    ("Emails failed", lambda row: row["period"][activity.EMAIL_FAILED]),
    ("Push sent", lambda row: row["period"][activity.PUSH_SENT]),
]


def _slug(text: str) -> str:
    return "-".join("".join(c if c.isalnum() else " " for c in text.lower()).split()) or "export"


def _csv_cell(value: Any) -> Any:
    # Spreadsheet apps run cells starting with = + - @ as formulas; organisation names are
    # chosen by the public, so neutralise them.
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


@router.get("/organizations.csv")
async def organization_insights_csv(
    days: int = Days, _: User = Owner, db: AsyncSession = Db
) -> Response:
    rows = await _organization_rows(db, days)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([title for title, _ in CSV_COLUMNS])
    for row in rows:
        writer.writerow([_csv_cell(value(row)) for _, value in CSV_COLUMNS])
    filename = f"{_slug(settings.PRODUCT_NAME)}-organisations-{activity.platform_today().isoformat()}-{days}d.csv"
    return Response(
        # A byte-order mark so Excel opens names with accents/Indian scripts correctly.
        content="﻿" + buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/organizations/{organization_id}")
async def one_organization_insights(
    organization_id: UUID, days: int = Days, _: User = Owner, db: AsyncSession = Db
) -> dict:
    organization = await db.get(Organization, organization_id)
    if organization is None:
        raise HTTPException(404, "Organisation not found")
    people = (await _people(db, [organization_id])).get(organization_id) or {
        "admins": 0,
        "coaches": 0,
        "clients": 0,
        "bookings": 0,
        "last_booking_at": None,
    }
    start, end, _previous_start, _previous_end = _period(days)
    return {
        "id": str(organization.id),
        "name": organization.name,
        "period": {"days": days, "start": start.isoformat(), "end": end.isoformat()},
        **people,
        "metrics": await _metrics(db, days, organization_id),
        "series": await _series(db, days, organization_id),
    }
