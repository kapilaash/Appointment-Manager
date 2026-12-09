"""Terms acceptance by organisations, and clients' privacy consent on public bookings."""

import sqlalchemy as sa

from alembic import op

revision = "0018_legal_consent"
down_revision = "0017_organization_terms"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("terms_version", sa.String(20)))
    op.add_column("organizations", sa.Column("terms_accepted_at", sa.DateTime(timezone=True)))
    op.add_column("students", sa.Column("privacy_consent_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("students", "privacy_consent_at")
    op.drop_column("organizations", "terms_accepted_at")
    op.drop_column("organizations", "terms_version")
