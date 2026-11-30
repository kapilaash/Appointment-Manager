# Multi-organisation design (Infinity Scheduler)

How one deployment serves many organisations safely. Read with `docs/ROADMAP.md`.

## Tenancy model

- One PostgreSQL database. Every organisation-owned row has `organization_id`.
- **Row-level security (RLS)** on every organisation-owned table, with `FORCE ROW LEVEL SECURITY`
  so the table owner obeys it too. The policy compares `organization_id` with the transaction
  setting `app.org_id`; when it is not set, no rows are visible and inserts fail (fail closed).
- `organization_id` defaults to `current_setting('app.org_id')`, so inserts made inside an
  organisation's request are tagged automatically.
- The application sets `app.org_id` at the start of every transaction from the signed-in
  membership (`app/tenancy.py`, SQLAlchemy `after_begin` hook on the session).
- Cross-organisation work (the worker's scheduled jobs, the platform owner console, sign-in
  lookups) explicitly sets `app.bypass_rls = on` for that transaction only.
- PostgreSQL superusers always bypass RLS. The app therefore runs queries as the non-superuser
  role `infinity_app` (`SET ROLE` on each pooled connection when `DB_SET_ROLE` is configured;
  in production the app's own login role is already a non-superuser).
- What RLS protects against: application bugs (a query that forgets its organisation filter).
  It is not a barrier against someone with direct database access, who could set
  `app.bypass_rls` themselves; database credentials stay on the server. Read-only tools such as
  DBeaver see no organisation rows unless the session runs `SET app.bypass_rls = 'on'` (or
  `SET app.org_id = '<organisation id>'`) first.
- Tables that are **not** organisation-owned: `users` (people are global), `organizations`,
  `memberships`, `plans`, `seat_requests`, `platform_audit_events`, `push_subscriptions`
  (a device belongs to a person), `account_tokens` (carry an optional organisation).

## People, roles and sessions

- `users`: one row per person (email unique). Optional password; optional Google identity;
  `email_verified_at`; `is_platform_owner` for the separate platform owner account.
- `memberships(user, organization, role admin|coach, status)`. A person can belong to several
  organisations.
- The server-side session stores the active organisation. After sign-in the person lands in
  their last organisation; others are offered in the account menu (switch organisation).
- `user.role` in request handlers is the role in the **active** organisation.

## Organisation lifecycle

`pending` (registered, waiting for the platform owner) → `active` → `suspended` (cannot sign
in, booking page closed, data kept) → reactivated, or `declined` (registration refused, with
a reason). Deletion is a separate, final step with a confirmation.

## Registration and verification

1. The person proves they own the email address: **Google sign-in** (OpenID Connect,
   authorization code flow with PKCE, state and nonce, ID token verified against Google's
   keys) or a **6-digit code** emailed to them (hashed, 10 minutes, 5 attempts, rate limited).
2. They enter organisation details (name, web name/slug, country, time zone, phone).
3. The organisation is created as `pending`; the platform owner is alerted (bell, push, email).

## Plans, seats and billing

- `plans` (free, premium; price, currency, admin and coach limits) are editable by the
  platform owner.
- Limits are checked when inviting or activating admins and coaches:
  `plan limit + extra seats granted`.
- Organisations ask for extra seats (`seat_requests`); the platform owner approves or declines.
- Premium is paid through **Razorpay subscriptions**. Checkout runs in Razorpay's own window;
  the server verifies payment signatures and webhooks (HMAC-SHA256) and processes each webhook
  event once. Without Razorpay keys, upgrades fall back to a request the owner approves.

## Platform owner console

Organisations (approve, decline, suspend, reactivate, delete), seat requests, plans, and an
audit log of every owner action. The owner sees organisation details and counts, not other
organisations' clients or bookings.
