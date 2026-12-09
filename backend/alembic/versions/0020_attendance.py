"""Attendance: a booking can be marked as a no-show after it ends."""

from alembic import op

revision = "0020_attendance"
down_revision = "0019_booking_reminders"
branch_labels = None
depends_on = None

OLD = "'requested', 'confirmed', 'declined', 'expired', 'cancelled', 'completed'"


def upgrade() -> None:
    op.drop_constraint(op.f("ck_appointment_status"), "appointments", type_="check")
    op.create_check_constraint(
        op.f("ck_appointment_status"),
        "appointments",
        f"status in ({OLD}, 'no_show')",
    )


def downgrade() -> None:
    op.execute("UPDATE appointments SET status = 'completed' WHERE status = 'no_show'")
    op.drop_constraint(op.f("ck_appointment_status"), "appointments", type_="check")
    op.create_check_constraint(op.f("ck_appointment_status"), "appointments", f"status in ({OLD})")
