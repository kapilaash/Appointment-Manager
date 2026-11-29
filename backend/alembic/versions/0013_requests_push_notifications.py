"""Client booking requests with slot holds, status links, in-app notifications and Web Push."""

import secrets

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0013_requests_push_notifications"
down_revision = "0012_account_security"
branch_labels = None
depends_on = None

# Same alphabet as app.scheduling.bookings: no 0/O/1/I so codes read clearly over the phone.
REFERENCE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

# 0003 passed already-prefixed names through the naming convention; align them with the models.
DOUBLE_PREFIXED = [
    ("ck_appointments_ck_appointment_occupied_bounds", "ck_appointment_occupied_bounds"),
    ("ck_appointments_ck_appointment_order", "ck_appointment_order"),
]

OLD_STATUSES = "status in ('confirmed', 'cancelled', 'completed')"
NEW_STATUSES = (
    "status in ('requested', 'confirmed', 'declined', 'expired', 'cancelled', 'completed')"
)
EXCLUDE_SQL = """ALTER TABLE appointments ADD CONSTRAINT ex_appointments_instructor_occupied
    EXCLUDE USING gist (instructor_id WITH =, tstzrange(occupied_from, occupied_until, '[)') WITH &&)
    WHERE (status IN ({statuses}))"""


def _new_reference(taken: set[str]) -> str:
    while True:
        code = "TCA-" + "".join(secrets.choice(REFERENCE_ALPHABET) for _ in range(6))
        if code not in taken:
            taken.add(code)
            return code


def upgrade() -> None:
    for old, new in DOUBLE_PREFIXED:
        op.execute(f"ALTER TABLE appointments RENAME CONSTRAINT {old} TO {new}")

    # --- appointments: request status, slot hold, decline reason, human reference
    op.add_column("appointments", sa.Column("decline_reason", sa.String(1000)))
    op.add_column("appointments", sa.Column("hold_expires_at", sa.DateTime(timezone=True)))
    op.add_column("appointments", sa.Column("reference", sa.String(12)))
    bind = op.get_bind()
    taken: set[str] = set()
    for (appointment_id,) in bind.execute(sa.text("SELECT id FROM appointments")).all():
        bind.execute(
            sa.text("UPDATE appointments SET reference = :ref WHERE id = :id"),
            {"ref": _new_reference(taken), "id": appointment_id},
        )
    op.alter_column("appointments", "reference", nullable=False)
    op.create_unique_constraint("uq_appointments_reference", "appointments", ["reference"])

    op.execute("ALTER TABLE appointments DROP CONSTRAINT ck_appointments_ck_appointment_status")
    op.execute(
        f"ALTER TABLE appointments ADD CONSTRAINT ck_appointment_status CHECK ({NEW_STATUSES})"
    )
    op.execute(
        "ALTER TABLE appointments ADD CONSTRAINT ck_appointment_request_hold "
        "CHECK ((status = 'requested') = (hold_expires_at IS NOT NULL))"
    )
    op.execute("ALTER TABLE appointments DROP CONSTRAINT ex_appointments_instructor_occupied")
    op.execute(EXCLUDE_SQL.format(statuses="'confirmed', 'requested'"))
    op.create_index(
        "ix_appointments_request_hold",
        "appointments",
        ["hold_expires_at"],
        postgresql_where=sa.text("status = 'requested'"),
    )

    # --- students: email optional, phone may be the only contact
    op.alter_column("students", "email", existing_type=sa.String(320), nullable=True)
    op.add_column(
        "students",
        sa.Column("whatsapp", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.execute(
        "ALTER TABLE students ADD CONSTRAINT ck_students_contact "
        "CHECK (email IS NOT NULL OR phone IS NOT NULL)"
    )

    # --- private client status links
    op.create_table(
        "booking_access_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "appointment_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("appointments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_booking_access_tokens_appointment_id", "booking_access_tokens", ["appointment_id"]
    )

    # --- in-app notification bell
    op.create_table(
        "notifications",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event_key", sa.String(36), nullable=False),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("body", sa.String(500), nullable=False),
        sa.Column("link", sa.String(300)),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("read_at", sa.DateTime(timezone=True)),
    )
    op.create_index(
        "uq_notifications_user_event", "notifications", ["user_id", "event_key"], unique=True
    )
    op.create_index(
        "ix_notifications_user_unread", "notifications", ["user_id", "read_at", "created_at"]
    )

    # --- Web Push devices
    op.create_table(
        "push_subscriptions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
        ),
        sa.Column(
            "appointment_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("appointments.id", ondelete="CASCADE"),
        ),
        sa.Column("endpoint", sa.Text(), nullable=False, unique=True),
        sa.Column("p256dh", sa.String(200), nullable=False),
        sa.Column("auth", sa.String(100), nullable=False),
        sa.Column("device_label", sa.String(120)),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("last_success_at", sa.DateTime(timezone=True)),
        sa.Column("failure_count", sa.Integer(), nullable=False, server_default="0"),
        sa.CheckConstraint(
            "num_nonnulls(user_id, appointment_id) = 1", name=op.f("ck_push_subscriptions_owner")
        ),
    )
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"])
    op.create_index(
        "ix_push_subscriptions_appointment_id", "push_subscriptions", ["appointment_id"]
    )

    op.add_column(
        "users",
        sa.Column(
            "notification_prefs",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "notification_events",
        sa.Column("channel", sa.String(10), nullable=False, server_default="email"),
    )
    op.create_check_constraint(
        op.f("ck_notification_events_channel"),
        "notification_events",
        "channel in ('email', 'push')",
    )


def downgrade() -> None:
    # Requests, declines and expiries have no equivalent before this revision.
    op.execute("DELETE FROM appointments WHERE status IN ('requested', 'declined', 'expired')")
    op.drop_constraint(op.f("ck_notification_events_channel"), "notification_events", type_="check")
    op.execute("DELETE FROM notification_events WHERE channel = 'push'")
    op.drop_column("notification_events", "channel")
    op.drop_column("users", "notification_prefs")
    op.drop_table("push_subscriptions")
    op.drop_table("notifications")
    op.drop_table("booking_access_tokens")

    op.execute("ALTER TABLE students DROP CONSTRAINT ck_students_contact")
    op.drop_column("students", "whatsapp")
    op.execute("UPDATE students SET email = 'removed@invalid.example' WHERE email IS NULL")
    op.alter_column("students", "email", existing_type=sa.String(320), nullable=False)

    op.drop_index("ix_appointments_request_hold", table_name="appointments")
    op.execute("ALTER TABLE appointments DROP CONSTRAINT ex_appointments_instructor_occupied")
    op.execute(EXCLUDE_SQL.format(statuses="'confirmed'"))
    op.execute("ALTER TABLE appointments DROP CONSTRAINT ck_appointment_request_hold")
    op.execute("ALTER TABLE appointments DROP CONSTRAINT ck_appointment_status")
    op.execute(
        f"ALTER TABLE appointments ADD CONSTRAINT ck_appointments_ck_appointment_status "
        f"CHECK ({OLD_STATUSES})"
    )
    op.drop_constraint("uq_appointments_reference", "appointments", type_="unique")
    op.drop_column("appointments", "reference")
    op.drop_column("appointments", "hold_expires_at")
    op.drop_column("appointments", "decline_reason")
    for old, new in DOUBLE_PREFIXED:
        op.execute(f"ALTER TABLE appointments RENAME CONSTRAINT {new} TO {old}")
