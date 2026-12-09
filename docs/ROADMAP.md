# Infinity Scheduler: goal, decisions, progress

This file is the single place to see where the project stands. Update it whenever a part is
finished or a decision changes.

## Goal

**Infinity Scheduler** is a booking and scheduling service that many organisations (academies,
tutors, coaching businesses) can use, including ones that can't afford paid tools like
Calendly or even an email service. Thirumal Chess Academy is the first organisation on it.

- Organisations register themselves; the **platform owner** approves each one.
- Each organisation has its own admins and coaches; one person may belong to several
  organisations.
- Clients book on the organisation's public page; an admin confirms every client booking.
- Works without email: in-app bell, push notifications, WhatsApp/phone follow-up.
- Free plan: 1 admin and 10 coaches. Organisations can ask the platform owner for more seats,
  or upgrade to Premium (Razorpay).

## Decisions (who decided, when)

| Decision | Choice | By |
|---|---|---|
| Product name | Infinity Scheduler | Owner, 2026-11-30 |
| New organisations | Approved by the platform owner | Owner, 2026-11-30 |
| Admins | Each organisation has its own admins; platform owner account is separate | Owner, 2026-11-30 |
| One person in several organisations | Yes; organisation admins decide who joins | Owner, 2026-11-30 |
| Public booking link | `https://<site>/<organisation-name>/book` | Owner, 2026-11-30 |
| Free plan | 1 admin, 10 coaches; extra seats by request, approved by the platform owner | Owner, 2026-11-30 |
| Premium | Razorpay subscriptions; plan prices and limits editable in the owner console | Owner, 2026-11-30 |
| Sign-in | Email + password, or Google; email ownership is always verified (Google, or a 6-digit code by email) | Owner, 2026-11-30 |
| Verification email sender | `shouldispell@gmail.com` for now (expect spam folder) | Owner, 2026-11-30 |
| Data isolation | Shared PostgreSQL database, `organization_id` on every organisation-owned row, enforced by row-level security in the database as well as in code | Engineering |
| GitHub | Work stays local unless the owner asks to push | Owner, 2026-11-30 |
| Hosting | One Oracle Cloud Always Free VM runs everything (Docker Compose) | Owner, 2026-11 |
| Owner Insights | Counts only (no client details); permanent daily counts per organisation, never cleaned up | Owner, 2026-12-08 |
| Coach skills & matching | Each organisation defines its own fields (no code per industry); bookings show only matching coaches; admins may override with a warning, recorded | Owner, 2026-12-08 |
| Automatic WhatsApp (Business Platform) | Later, as a Premium feature, once organisations pay | Owner, 2026-12-08 |

## Progress

| Area | Status |
|---|---|
| Core scheduling, approvals for coach changes, themes, premium UI | Done (on GitHub) |
| Passwords, 2-step sign-in, screenshot/accessibility checks, backups drill | Done (on GitHub) |
| Works without email: installable app, push, bell, client booking requests, WhatsApp follow-up | Done (on GitHub, `2cee29d`) |
| Infinity Scheduler multi-organisation: foundations (organisations, memberships, row-level security, isolation tests) | Done (local `main`) |
| Registration (Google or emailed code), owner console, seats and seat requests, Razorpay billing, all screens | Done (local `main`): 83 backend tests, 11 browser tests, 84 screenshot/accessibility checks pass |
| Owner Insights: bookings made/confirmed/cancelled/rescheduled/declined/expired, emails and push per organisation and day, trends, CSV | Done (local `main`): 87 backend tests, 11 browser tests, 91 screenshot/accessibility checks pass |
| Coach skills & custom fields (organisation-defined fields, matching, override) | Next (approved 2026-12-08) |
| Oracle server (private mode, backups to Object Storage, uptime alerts) | Waiting for the owner to create the server |
| Google/Outlook calendar sync, video links, automatic WhatsApp (Premium) | Later |

## Next

1. **Coach skills & custom fields** (approved plan):
   - Admins build their own fields in Settings: text, long text, number, date, yes/no,
     one choice, several choices. Each field says who answers it (coach profile, client
     booking, staff sign-up), whether it is required, who may edit it (coach or admin only).
   - Matching rules: within range, at most, at least, includes, info only.
   - Public and admin booking show only matching coaches; admins may override with a
     warning, recorded on the booking.
   - Answers are validated on the server, snapshotted on each booking; fields are archived,
     never deleted; choice options keep permanent ids; about 30 fields per organisation.
   - Starter templates: Chess academy, School/tuition, Music, Sports/fitness, Blank.
   - Build order: field builder + coach skills + admin matching; client questions + public
     matching; templates + answers on appointments; sign-up questions; tests/screenshots.
2. Owner: create your platform owner account and the credentials below.
3. Push to GitHub when you're ready (CI also runs the organisation journey).
4. Oracle server set-up (private mode, backups to Object Storage, uptime alerts).
5. Later: calendar sync, video links, automatic WhatsApp messages (Premium).

## Reminders for the owner

- **Professional email sender.** Verification codes come from `shouldispell@gmail.com` through
  Gmail for now and will often land in spam. Before real launch, move to a domain address with
  a transactional email service (for example Amazon SES, Resend or Postmark) and SPF, DKIM and
  DMARC set up.
- **Credentials to create** (never paste them into chat; put them in `.env` / `.env.oci`):
  - Gmail App Password for `shouldispell@gmail.com` (`SMTP_USER`, `SMTP_PASSWORD`).
  - Google sign-in client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`). See
    `docs/setup-google-sign-in.md`.
  - Razorpay test keys, then live keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
    `RAZORPAY_WEBHOOK_SECRET`). See `docs/setup-razorpay.md`.
- **Change the admin password** of `admin@chessacademy.com` (still a weak password).
- **Create your platform owner account** with
  `docker compose exec backend python -m app.cli create-platform-owner --email YOUR_EMAIL`.
- **Old test coach accounts** from early test runs are still active in the local database. For local testing, Thirumal Chess Academy was given 50 extra coach seats (recorded in the audit log); review this in the owner console.
- **Test owner account** `e2e-owner@example.com` exists only in the local database for automated tests; it is not your account.
