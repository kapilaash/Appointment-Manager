"""Infinity Scheduler: organisations, memberships, plans, and row-level security.

Existing data becomes the first organisation, Thirumal Chess Academy. Every organisation-owned
table gets organization_id (defaulting to the transaction's app.org_id) and a row-level
security policy. See docs/multi-organisation-design.md.
"""

import json
import uuid

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0014_organizations"
down_revision = "0013_requests_push_notifications"
branch_labels = None
depends_on = None

APP_ROLE = "infinity_app"
FIRST_ORG_SLUG = "thirumal-chess-academy"
CURRENT_ORG = "nullif(current_setting('app.org_id', true), '')::uuid"
BYPASS = "current_setting('app.bypass_rls', true) = 'on'"

# Organisation-owned tables (row-level security applies).
TENANT_TABLES = [
    "instructors",
    "availability_rules",
    "availability_exceptions",
    "students",
    "appointments",
    "booking_access_tokens",
    "change_requests",
    "academy_settings",
]
# Mostly organisation-owned, but account-level rows (password-change notices, platform-owner
# alerts) have no organisation; those rows are visible regardless of the active organisation.
OPTIONAL_TENANT_TABLES = ["outbox_events", "notification_events", "notifications"]
GLOBAL_TABLES = [
    "plans",
    "organizations",
    "memberships",
    "seat_requests",
    "platform_audit_events",
    "billing_events",
]


def _uuid() -> sa.Column:
    return sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True)


def _timestamps() -> list[sa.Column]:
    now = sa.text("now()")
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
    ]


def _fk(column: str, table: str, ondelete: str | None = None, **kw) -> sa.Column:
    return sa.Column(
        column,
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey(f"{table}.id", ondelete=ondelete),
        **kw,
    )


def upgrade() -> None:
    bind = op.get_bind()

    # --- plans
    op.create_table(
        "plans",
        _uuid(),
        sa.Column("code", sa.String(30), nullable=False, unique=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("price_minor", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("currency", sa.String(3), nullable=False, server_default="INR"),
        sa.Column("billing_interval", sa.String(10), nullable=False, server_default="month"),
        sa.Column("max_admins", sa.Integer(), nullable=False),
        sa.Column("max_coaches", sa.Integer(), nullable=False),
        sa.Column("is_public", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("razorpay_plan_id", sa.String(64)),
        *_timestamps(),
        sa.CheckConstraint("price_minor >= 0", name=op.f("ck_plans_price")),
        sa.CheckConstraint("max_admins >= 1 and max_coaches >= 0", name=op.f("ck_plans_limits")),
        sa.CheckConstraint("billing_interval in ('month', 'year')", name=op.f("ck_plans_interval")),
    )
    free_id, premium_id = uuid.uuid4(), uuid.uuid4()
    plans = sa.table(
        "plans",
        sa.column("id", postgresql.UUID(as_uuid=True)),
        sa.column("code"),
        sa.column("name"),
        sa.column("price_minor"),
        sa.column("max_admins"),
        sa.column("max_coaches"),
    )
    op.bulk_insert(
        plans,
        [
            {"id": free_id, "code": "free", "name": "Free", "price_minor": 0,
             "max_admins": 1, "max_coaches": 10},
            # Placeholder price; the platform owner sets the real one in the owner console.
            {"id": premium_id, "code": "premium", "name": "Premium", "price_minor": 49900,
             "max_admins": 5, "max_coaches": 50},
        ],
    )  # fmt: skip

    # --- organisations
    op.create_table(
        "organizations",
        _uuid(),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("slug", sa.String(40), nullable=False, unique=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("country_code", sa.String(2)),
        sa.Column("timezone", sa.String(80), nullable=False, server_default="UTC"),
        sa.Column("contact_phone", sa.String(40)),
        sa.Column("reference_prefix", sa.String(4), nullable=False, server_default="BK"),
        _fk("plan_id", "plans", nullable=False),
        sa.Column("extra_admins", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("extra_coaches", sa.Integer(), nullable=False, server_default="0"),
        _fk("created_by", "users", "SET NULL"),
        _fk("reviewed_by", "users", "SET NULL"),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("review_note", sa.String(1000)),
        sa.Column("subscription_status", sa.String(24)),
        sa.Column("razorpay_subscription_id", sa.String(64), unique=True),
        sa.Column("current_period_end", sa.DateTime(timezone=True)),
        *_timestamps(),
        sa.CheckConstraint(
            "status in ('pending', 'active', 'suspended', 'declined')",
            name=op.f("ck_organizations_status"),
        ),
        sa.CheckConstraint(
            "slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'", name=op.f("ck_organizations_slug")
        ),
        sa.CheckConstraint(
            "extra_admins >= 0 and extra_coaches >= 0", name=op.f("ck_organizations_extra_seats")
        ),
    )
    op.create_index("ix_organizations_status_created", "organizations", ["status", "created_at"])

    op.create_table(
        "memberships",
        _uuid(),
        _fk("user_id", "users", "CASCADE", nullable=False),
        _fk("organization_id", "organizations", "CASCADE", nullable=False),
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        *_timestamps(),
        sa.UniqueConstraint("user_id", "organization_id", name="uq_memberships_user_organization"),
        sa.CheckConstraint("role in ('admin', 'coach')", name=op.f("ck_memberships_role")),
    )
    op.create_index("ix_memberships_user_id", "memberships", ["user_id"])
    op.create_index("ix_memberships_organization_id", "memberships", ["organization_id"])

    op.create_table(
        "seat_requests",
        _uuid(),
        _fk("organization_id", "organizations", "CASCADE", nullable=False),
        _fk("requested_by", "users", "SET NULL"),
        sa.Column("extra_admins", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("extra_coaches", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("note", sa.String(1000)),
        sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
        _fk("reviewed_by", "users", "SET NULL"),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("review_note", sa.String(1000)),
        *_timestamps(),
        sa.CheckConstraint(
            "status in ('pending', 'approved', 'declined', 'withdrawn')",
            name=op.f("ck_seat_requests_status"),
        ),
        sa.CheckConstraint(
            "extra_admins >= 0 and extra_coaches >= 0 and extra_admins + extra_coaches > 0",
            name=op.f("ck_seat_requests_amount"),
        ),
    )
    op.create_index("ix_seat_requests_organization_id", "seat_requests", ["organization_id"])
    op.create_index(
        "uq_seat_requests_one_pending",
        "seat_requests",
        ["organization_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )

    op.create_table(
        "platform_audit_events",
        _uuid(),
        _fk("actor_id", "users", "SET NULL"),
        sa.Column("action", sa.String(60), nullable=False),
        _fk("organization_id", "organizations", "SET NULL"),
        sa.Column("detail", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_platform_audit_events_organization_id", "platform_audit_events", ["organization_id"]
    )
    op.create_index("ix_platform_audit_events_created_at", "platform_audit_events", ["created_at"])

    op.create_table(
        "billing_events",
        _uuid(),
        sa.Column("provider", sa.String(20), nullable=False, server_default="razorpay"),
        sa.Column("event_id", sa.String(100), nullable=False),
        sa.Column("event_type", sa.String(60), nullable=False),
        _fk("organization_id", "organizations", "SET NULL"),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("note", sa.Text()),
        sa.UniqueConstraint("provider", "event_id", name="uq_billing_events_provider_event"),
    )
    op.create_index("ix_billing_events_organization_id", "billing_events", ["organization_id"])

    # --- the first organisation and everyone's membership in it
    counts = dict(
        bind.execute(
            sa.text("SELECT role::text, count(*) FROM users WHERE is_active GROUP BY role")
        ).all()
    )
    extra_admins = max(0, counts.get("admin", 0) - 1)
    extra_coaches = max(0, counts.get("instructor", 0) - 10)
    org_id = uuid.uuid4()
    bind.execute(
        sa.text(
            "INSERT INTO organizations (id, name, slug, status, country_code, timezone, "
            "reference_prefix, plan_id, extra_admins, extra_coaches, reviewed_at) "
            "VALUES (:id, 'Thirumal Chess Academy', :slug, 'active', 'IN', 'Asia/Kolkata', "
            "'TCA', :plan, :admins, :coaches, now())"
        ),
        {
            "id": org_id,
            "slug": FIRST_ORG_SLUG,
            "plan": free_id,
            "admins": extra_admins,
            "coaches": extra_coaches,
        },
    )
    bind.execute(
        sa.text(
            "INSERT INTO platform_audit_events (id, action, organization_id, detail) "
            "VALUES (:id, 'organization.migrated', :org, CAST(:detail AS jsonb))"
        ),
        {
            "id": uuid.uuid4(),
            "org": org_id,
            "detail": json.dumps(
                {
                    "note": "Existing academy moved into Infinity Scheduler; seats in use kept.",
                    "extra_admins": extra_admins,
                    "extra_coaches": extra_coaches,
                }
            ),
        },
    )
    bind.execute(
        sa.text(
            "INSERT INTO memberships (id, user_id, organization_id, role, is_active) "
            "SELECT gen_random_uuid(), id, :org, "
            "CASE WHEN role::text = 'admin' THEN 'admin' ELSE 'coach' END, is_active FROM users"
        ),
        {"org": org_id},
    )

    # --- people become global; roles live on memberships
    op.drop_column("users", "role")
    op.execute("DROP TYPE IF EXISTS user_role")
    op.alter_column("users", "password_hash", existing_type=sa.String(255), nullable=True)
    op.add_column("users", sa.Column("google_sub", sa.String(255), unique=True))
    op.add_column("users", sa.Column("email_verified_at", sa.DateTime(timezone=True)))
    op.add_column(
        "users",
        sa.Column(
            "is_platform_owner", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    # Existing accounts were created by invitation or by an administrator.
    op.execute("UPDATE users SET email_verified_at = created_at")

    op.add_column("account_tokens", _fk("organization_id", "organizations", "CASCADE"))
    op.add_column("account_tokens", sa.Column("role", sa.String(10)))
    op.create_index("ix_account_tokens_organization_id", "account_tokens", ["organization_id"])
    op.execute(
        f"UPDATE account_tokens SET organization_id = '{org_id}', role = 'coach' "
        "WHERE purpose = 'coach_invitation'"
    )

    # --- organisation-owned tables
    for table in [*TENANT_TABLES, *OPTIONAL_TENANT_TABLES]:
        op.add_column(table, _fk("organization_id", "organizations", "CASCADE"))
        op.execute(f"UPDATE {table} SET organization_id = '{org_id}'")
        if table in TENANT_TABLES:
            op.alter_column(table, "organization_id", nullable=False)
        op.execute(f"ALTER TABLE {table} ALTER COLUMN organization_id SET DEFAULT {CURRENT_ORG}")
        op.create_index(f"ix_{table}_organization_id", table, ["organization_id"])

    op.drop_constraint("uq_instructors_user_id", "instructors", type_="unique")
    op.create_unique_constraint(
        "uq_instructors_organization_user", "instructors", ["organization_id", "user_id"]
    )
    op.create_index("ix_instructors_user_id", "instructors", ["user_id"])
    op.drop_constraint("pk_academy_settings", "academy_settings", type_="primary")
    op.create_primary_key("pk_academy_settings", "academy_settings", ["organization_id", "key"])

    # --- row-level security
    # Superusers bypass RLS, so the app queries as a dedicated non-superuser role
    # (DB_SET_ROLE). Create it where the migrating role is allowed to; in production the app's
    # own login role is already a non-superuser and simply owns the tables (FORCE applies).
    op.execute(
        f"""
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}')
             AND (SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user) THEN
            CREATE ROLE {APP_ROLE} NOLOGIN;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
            EXECUTE 'GRANT USAGE ON SCHEMA public TO {APP_ROLE}';
            EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_ROLE}';
            EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_ROLE}';
            EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {APP_ROLE}';
            EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {APP_ROLE}';
          END IF;
        END $$;
        """
    )
    for table in TENANT_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY organization_isolation ON {table} "
            f"USING (organization_id = {CURRENT_ORG} OR {BYPASS}) "
            f"WITH CHECK (organization_id = {CURRENT_ORG} OR {BYPASS})"
        )
    for table in OPTIONAL_TENANT_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY organization_isolation ON {table} "
            f"USING (organization_id IS NULL OR organization_id = {CURRENT_ORG} OR {BYPASS}) "
            f"WITH CHECK (organization_id IS NULL OR organization_id = {CURRENT_ORG} OR {BYPASS})"
        )


def downgrade() -> None:
    for table in [*TENANT_TABLES, *OPTIONAL_TENANT_TABLES]:
        op.execute(f"DROP POLICY IF EXISTS organization_isolation ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")

    # Only the first organisation's data can go back to a single-academy schema.
    first = f"(SELECT id FROM organizations WHERE slug = '{FIRST_ORG_SLUG}')"
    for table in [*TENANT_TABLES, *OPTIONAL_TENANT_TABLES]:
        op.execute(f"DELETE FROM {table} WHERE organization_id IS DISTINCT FROM {first}")

    op.drop_constraint("pk_academy_settings", "academy_settings", type_="primary")
    op.create_primary_key("pk_academy_settings", "academy_settings", ["key"])
    op.drop_index("ix_instructors_user_id", table_name="instructors")
    op.drop_constraint("uq_instructors_organization_user", "instructors", type_="unique")
    op.create_unique_constraint("uq_instructors_user_id", "instructors", ["user_id"])
    for table in [*TENANT_TABLES, *OPTIONAL_TENANT_TABLES]:
        op.drop_index(f"ix_{table}_organization_id", table_name=table)
        op.drop_column(table, "organization_id")

    op.drop_index("ix_account_tokens_organization_id", table_name="account_tokens")
    op.drop_column("account_tokens", "role")
    op.drop_column("account_tokens", "organization_id")

    op.execute("CREATE TYPE user_role AS ENUM ('admin', 'instructor')")
    op.add_column(
        "users",
        sa.Column(
            "role",
            postgresql.ENUM("admin", "instructor", name="user_role", create_type=False),
            nullable=False,
            server_default="instructor",
        ),
    )
    op.execute(
        "UPDATE users u SET role = 'admin' FROM memberships m "
        f"WHERE m.user_id = u.id AND m.role = 'admin' AND m.organization_id = {first}"
    )
    op.alter_column("users", "role", server_default=None)
    op.execute("UPDATE users SET password_hash = '!' WHERE password_hash IS NULL")
    op.alter_column("users", "password_hash", existing_type=sa.String(255), nullable=False)
    op.drop_column("users", "is_platform_owner")
    op.drop_column("users", "email_verified_at")
    op.drop_column("users", "google_sub")

    for table in reversed(GLOBAL_TABLES):
        op.drop_table(table)
