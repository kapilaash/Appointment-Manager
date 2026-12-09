"""Google Calendar sync: per-person connections and booking-to-event links."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0022_calendar_sync"
down_revision = "0021_branding"
branch_labels = None
depends_on = None

APP_ROLE = "infinity_app"


def upgrade() -> None:
    op.create_table(
        "calendar_connections",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("provider", sa.String(20), nullable=False, server_default="google"),
        sa.Column("account_email", sa.String(320)),
        sa.Column("refresh_token_encrypted", sa.Text(), nullable=False),
        sa.Column("calendar_id", sa.String(200), nullable=False, server_default="primary"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("last_synced_at", sa.DateTime(timezone=True)),
        sa.Column("last_error", sa.String(300)),
    )
    op.create_index("ix_calendar_connections_id", "calendar_connections", ["id"])
    op.create_table(
        "calendar_event_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "appointment_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("appointments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event_id", sa.String(300), nullable=False),
        sa.UniqueConstraint(
            "appointment_id", "user_id", name="uq_calendar_event_links_booking_user"
        ),
    )
    op.create_index("ix_calendar_event_links_id", "calendar_event_links", ["id"])
    op.create_index(
        "ix_calendar_event_links_appointment_id", "calendar_event_links", ["appointment_id"]
    )
    op.execute(
        f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_connections, calendar_event_links TO {APP_ROLE}';
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("calendar_event_links")
    op.drop_table("calendar_connections")
