"""Fields & matching: organisation-defined fields, coach skills, booking answers.

custom_fields is organisation-owned (row-level security like the other tenant tables).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0016_custom_fields"
down_revision = "0015_activity_counts"
branch_labels = None
depends_on = None

APP_ROLE = "infinity_app"
CURRENT_ORG = "nullif(current_setting('app.org_id', true), '')::uuid"
BYPASS = "current_setting('app.bypass_rls', true) = 'on'"
TYPES = "'text', 'long_text', 'number', 'date', 'boolean', 'choice', 'multi_choice'"
RULES = "'none', 'range', 'at_most', 'at_least', 'includes', 'overlaps'"


def upgrade() -> None:
    now = sa.text("now()")
    op.create_table(
        "custom_fields",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "organization_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
            server_default=sa.text(CURRENT_ORG),
        ),
        sa.Column("key", sa.String(40), nullable=False),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("help_text", sa.String(300)),
        sa.Column("field_type", sa.String(20), nullable=False),
        sa.Column("options", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("min_value", sa.Float()),
        sa.Column("max_value", sa.Float()),
        sa.Column("ask_coaches", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("ask_clients", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("coach_required", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("client_required", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("coach_editable", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("ask_on_signup", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("match_rule", sa.String(12), nullable=False, server_default="none"),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
        sa.UniqueConstraint("organization_id", "key", name="uq_custom_fields_organization_key"),
        sa.CheckConstraint(f"field_type in ({TYPES})", name="ck_custom_fields_type"),
        sa.CheckConstraint(f"match_rule in ({RULES})", name="ck_custom_fields_rule"),
        sa.CheckConstraint(
            "match_rule = 'none' or (ask_coaches and ask_clients)",
            name="ck_custom_fields_match_needs_both",
        ),
        sa.CheckConstraint(
            "not (match_rule in ('range', 'at_most', 'at_least')) or field_type = 'number'",
            name="ck_custom_fields_number_rule",
        ),
        sa.CheckConstraint(
            "not (match_rule in ('includes', 'overlaps')) "
            "or field_type in ('choice', 'multi_choice')",
            name="ck_custom_fields_choice_rule",
        ),
        sa.CheckConstraint("ask_coaches or ask_clients", name="ck_custom_fields_audience"),
    )
    op.create_index("ix_custom_fields_id", "custom_fields", ["id"])
    op.create_index("ix_custom_fields_organization_id", "custom_fields", ["organization_id"])
    rule = f"organization_id = {CURRENT_ORG} OR {BYPASS}"
    op.execute("ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE custom_fields FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY organization_isolation ON custom_fields USING ({rule}) WITH CHECK ({rule})"
    )
    op.execute(
        f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON custom_fields TO {APP_ROLE}';
            END IF;
        END $$;
        """
    )
    op.add_column(
        "instructors",
        sa.Column(
            "custom_values",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "appointments",
        sa.Column(
            "custom_answers",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column("appointments", sa.Column("match_override", postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column("appointments", "match_override")
    op.drop_column("appointments", "custom_answers")
    op.drop_column("instructors", "custom_values")
    op.drop_table("custom_fields")
