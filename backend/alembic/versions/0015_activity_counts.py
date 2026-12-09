"""Owner Insights: permanent daily activity counts.

Counts bookings (made, confirmed, cancelled, rescheduled, declined, expired), emails and push
notifications per organisation per day. Existing history is backfilled from the current
tables (best effort: cancellations, declines and reschedules are dated by the booking's last
change).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0015_activity_counts"
down_revision = "0014_organizations"
branch_labels = None
depends_on = None

APP_ROLE = "infinity_app"
ZONE = "Asia/Kolkata"


def _day(column: str) -> str:
    return f"(({column}) AT TIME ZONE '{ZONE}')::date"


BACKFILL = [
    # (metric, table, day column, condition)
    ("booking.created", "appointments", "created_at", "created_by IS NOT NULL"),
    ("booking.requested", "appointments", "created_at", "created_by IS NULL"),
    (
        "booking.confirmed",
        "appointments",
        "created_at",
        "created_by IS NULL AND status IN ('confirmed', 'completed', 'cancelled')",
    ),
    ("booking.declined", "appointments", "updated_at", "status = 'declined'"),
    ("booking.expired", "appointments", "updated_at", "status = 'expired'"),
    ("booking.cancelled", "appointments", "updated_at", "status = 'cancelled'"),
    ("booking.rescheduled", "appointments", "updated_at", "reschedule_reason IS NOT NULL"),
    (
        "email.sent",
        "notification_events",
        "created_at",
        "channel = 'email' AND delivery_status = 'provider_accepted'",
    ),
    (
        "email.failed",
        "notification_events",
        "created_at",
        "channel = 'email' AND delivery_status = 'failed'",
    ),
    (
        "push.sent",
        "notification_events",
        "created_at",
        "channel = 'push' AND delivery_status = 'provider_accepted'",
    ),
    (
        "push.failed",
        "notification_events",
        "created_at",
        "channel = 'push' AND delivery_status = 'failed'",
    ),
]


def upgrade() -> None:
    op.create_table(
        "activity_counts",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("metric", sa.String(40), nullable=False),
        sa.Column("count", sa.BigInteger(), nullable=False, server_default="0"),
    )
    op.create_index(
        "uq_activity_counts_day_org_metric",
        "activity_counts",
        ["day", "organization_id", "metric"],
        unique=True,
        postgresql_nulls_not_distinct=True,
    )
    op.create_index("ix_activity_counts_org_day", "activity_counts", ["organization_id", "day"])
    op.execute(
        f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE ON activity_counts TO {APP_ROLE}';
                EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_ROLE}';
            END IF;
        END $$;
        """
    )
    for metric, table, column, condition in BACKFILL:
        op.execute(
            f"""
            INSERT INTO activity_counts (day, organization_id, metric, count)
            SELECT {_day(column)}, organization_id, '{metric}', count(*)
            FROM {table}
            WHERE {condition}
            GROUP BY 1, 2
            ON CONFLICT (day, organization_id, metric)
            DO UPDATE SET count = activity_counts.count + excluded.count
            """
        )


def downgrade() -> None:
    op.drop_index("ix_activity_counts_org_day", table_name="activity_counts")
    op.drop_index("uq_activity_counts_day_org_metric", table_name="activity_counts")
    op.drop_table("activity_counts")
