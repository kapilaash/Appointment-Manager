"""Organisation branding for public booking pages: colour and logo."""

import sqlalchemy as sa

from alembic import op

revision = "0021_branding"
down_revision = "0020_attendance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("brand_color", sa.String(7)))
    op.add_column("organizations", sa.Column("logo", sa.LargeBinary()))
    op.add_column("organizations", sa.Column("logo_type", sa.String(20)))
    op.add_column("organizations", sa.Column("logo_updated_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    for name in ("logo_updated_at", "logo_type", "logo", "brand_color"):
        op.drop_column("organizations", name)
