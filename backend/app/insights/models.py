"""Permanent daily counts for the platform owner's Insights.

One row per (day, organisation, metric). Rows are only ever added to, never cleaned up, and
have no foreign key, so platform totals stay correct even after housekeeping removes technical
records or an organisation is deleted. Only counts are stored: no names, emails or phone
numbers. Not row-level-security scoped: only the platform owner's console reads it.
"""

from datetime import date
from uuid import UUID

from sqlalchemy import BigInteger, Date, Identity, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ActivityCount(Base):
    __tablename__ = "activity_counts"
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    day: Mapped[date] = mapped_column(Date, nullable=False)
    # NULL for account-level activity that belongs to no organisation (e.g. sign-up codes).
    organization_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    metric: Mapped[str] = mapped_column(String(40), nullable=False)
    count: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    __table_args__ = (
        Index(
            "uq_activity_counts_day_org_metric",
            "day",
            "organization_id",
            "metric",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        Index("ix_activity_counts_org_day", "organization_id", "day"),
    )
