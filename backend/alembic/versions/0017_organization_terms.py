"""Each organisation's own words: staff (Coach/Teacher), clients (Student/Client) and bookings
(Demo class/Appointment). Thirumal Chess Academy keeps the words it already used."""

import sqlalchemy as sa

from alembic import op

revision = "0017_organization_terms"
down_revision = "0016_custom_fields"
branch_labels = None
depends_on = None

COLUMNS = {
    "staff_term": "Coach",
    "staff_term_plural": "Coaches",
    "client_term": "Student",
    "client_term_plural": "Students",
    "session_term": "Appointment",
    "session_term_plural": "Appointments",
}


def upgrade() -> None:
    for name, default in COLUMNS.items():
        op.add_column(
            "organizations",
            sa.Column(name, sa.String(40), nullable=False, server_default=default),
        )
    op.execute(
        "UPDATE organizations SET session_term = 'Demo class', "
        "session_term_plural = 'Demo classes' WHERE slug = 'thirumal-chess-academy'"
    )


def downgrade() -> None:
    for name in COLUMNS:
        op.drop_column("organizations", name)
