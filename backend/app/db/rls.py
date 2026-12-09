"""Row-level security definitions, shared by the test database setup.

Migration 0014 applies the same rules to real databases; tests build their schema from the
models, then run these statements. Keep both in step.
"""

APP_ROLE = "infinity_app"
CURRENT_ORG = "nullif(current_setting('app.org_id', true), '')::uuid"
BYPASS = "current_setting('app.bypass_rls', true) = 'on'"

TENANT_TABLES = (
    "instructors",
    "availability_rules",
    "availability_exceptions",
    "students",
    "appointments",
    "booking_access_tokens",
    "change_requests",
    "academy_settings",
    "custom_fields",
)
# Account-level rows (no organisation) are allowed in these tables.
OPTIONAL_TENANT_TABLES = ("outbox_events", "notification_events", "notifications")


def policy_statements() -> list[str]:
    statements = []
    for table in TENANT_TABLES:
        rule = f"organization_id = {CURRENT_ORG} OR {BYPASS}"
        statements += _policy(table, rule)
    for table in OPTIONAL_TENANT_TABLES:
        rule = f"organization_id IS NULL OR organization_id = {CURRENT_ORG} OR {BYPASS}"
        statements += _policy(table, rule)
    return statements


def _policy(table: str, rule: str) -> list[str]:
    return [
        f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY",
        f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
        f"DROP POLICY IF EXISTS organization_isolation ON {table}",
        f"CREATE POLICY organization_isolation ON {table} USING ({rule}) WITH CHECK ({rule})",
    ]


def role_statements() -> list[str]:
    """Create the non-superuser query role (if allowed) and grant it table access."""
    return [
        f"""
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
            CREATE ROLE {APP_ROLE} NOLOGIN;
          END IF;
        END $$;
        """,
        f"GRANT USAGE ON SCHEMA public TO {APP_ROLE}",
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_ROLE}",
        f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_ROLE}",
    ]
