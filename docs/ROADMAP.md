# TimeOkay: goal, decisions, progress

This file is the single place to see where the project stands. Update it whenever a part is
finished or a decision changes.

## Goal

**TimeOkay** (called Infinity Scheduler until 2026-12-09, then Meeting Scheduler until 2026-12-10) is a booking and scheduling service that many organisations (academies,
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
| Product name | **TimeOkay** (was Infinity Scheduler, then Meeting Scheduler); one setting: backend `PRODUCT_NAME`, frontend `src/lib/brand.ts` | Owner, 2026-12-10 |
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
| Hosting | One server runs everything (Docker Compose). Oracle Always Free planned; Oracle sign-in is blocked, so the 2026-12-11 plan is DigitalOcean Bangalore on student credit (see Reminders → Hosting) | Owner, 2026-11 / 2026-12-11 |
| Owner Insights | Counts only (no client details); permanent daily counts per organisation, never cleaned up | Owner, 2026-12-08 |
| Coach skills & matching | Each organisation defines its own fields (no code per industry); bookings show only matching coaches; admins may override with a warning, recorded | Owner, 2026-12-08 |
| Automatic WhatsApp (Business Platform) | Later, as a Premium feature, once organisations pay | Owner, 2026-12-08 |

## Progress

| Area | Status |
|---|---|
| Core scheduling, approvals for coach changes, themes, premium UI | Done (on GitHub) |
| Passwords, 2-step sign-in, screenshot/accessibility checks, backups drill | Done (on GitHub) |
| Works without email: installable app, push, bell, client booking requests, WhatsApp follow-up | Done (on GitHub, `2cee29d`) |
| Multi-organisation: foundations (organisations, memberships, row-level security, isolation tests) | Done (local `main`) |
| Registration (Google or emailed code), owner console, seats and seat requests, Razorpay billing, all screens | Done (local `main`): 83 backend tests, 11 browser tests, 84 screenshot/accessibility checks pass |
| Owner Insights: bookings made/confirmed/cancelled/rescheduled/declined/expired, emails and push per organisation and day, trends, CSV | Done (local `main`): 87 backend tests, 11 browser tests, 91 screenshot/accessibility checks pass |
| Coach skills & custom fields (organisation-defined fields, matching, override, templates, sign-up questions); see `docs/custom-fields.md` | Done (local `main`) |
| Oracle server (private mode, backups to Object Storage, uptime alerts) | Waiting for the owner to create the server |
| Google/Outlook calendar sync, video links, automatic WhatsApp (Premium) | Later |

## Next (approved by the owner 2026-12-09, in this order)

Work through these one at a time, each in tested commits merged to local `main`:

1. ✅ **Fields page polish + fix** (done 2026-12-09): applying a template brings back archived fields it contains
   (it used to skip them silently); clear Edit / Archive buttons with a red highlight on the
   field being archived, undo, real Delete for fields nobody has answered; labelled move buttons.
2. ✅ **Rename to "Meeting Scheduler"** (done 2026-12-09), with the name in one setting (backend `PRODUCT_NAME`,
   frontend `src/lib/brand.ts`) so a later rename is one line.
3. ✅ **Own words per organisation** (done 2026-12-09): Organisation & plan → Your words. Staff
   (Coach, Teacher, Doctor...), clients (Student, Client, Patient...) and bookings (Demo class,
   Appointment, Consultation...). Stored on `organizations.*_term`; backend
   `app/organizations/terms.py`, frontend `features/organization/terms.ts` (`wordsFrom`, `say`)
   and `useWords()`. Used in navigation, every admin/staff screen, public booking and status
   pages, calendar files, emails, push and bell. Platform-owner pages use neutral words.
4. ✅ **Legal & data rights** (done 2026-12-09): `/terms` and `/privacy` pages (settings
   `LEGAL_*`, `TERMS_VERSION`); registering an organisation requires accepting them (stored on
   the organisation); public bookings require privacy consent incl. parent/guardian for under-18s
   (`students.privacy_consent_at`); clients delete their own details from the status link;
   admins download all organisation data as a ZIP (audited); erasure also clears booking answers.
5. ✅ **Public homepage** (done 2026-12-09) at `/` for signed-out visitors; sign-in moved to
   `/login` (sign-out returns there).
6. ✅ **Getting-started checklist** (done 2026-12-09) on the admin dashboard.
7. ✅ **Reminders before a booking** (done 2026-12-09): Settings → first/second reminder (default
   24 h and 2 h; 0 = off); bell + push to the staff member, push + email to the client; skipped
   for bookings made inside the window; reset when rescheduled (`app/scheduling/reminders.py`).
8. ✅ **Clients cancel or reschedule from their status link** (done 2026-12-09) until the
   notice period in Settings (default 24 h; 0 = never); requests can be withdrawn.
9. ✅ **Attendance / no-shows** (done 2026-12-09): Appointments → Attended / Didn’t come after a
   booking ends (correctable); new status `no_show`; per-person numbers on the admin dashboard
   (`/api/v1/team-numbers`); counted in owner Insights as `booking.attended` / `booking.no_show`.
10. ✅ **Organisation branding** (done 2026-12-09): Organisation & plan → Your booking page’s look
    (logo resized in the browser to 256 px, PNG/JPEG/WebP only, checked by content; brand colour
    with automatic readable text colour). Used on the public booking and status pages (light
    themes; dark theme keeps its own colours).
11. ✅ **Google Calendar sync** (done 2026-12-09): My profile → Google Calendar. Bookings are
    mirrored (requests tentative, removed when cancelled/declined), Google busy times block
    bookable slots (cached 5 min), encrypted refresh token, best effort (`app/calendar_sync/`).
    Needs Calendar API + scopes + redirect URI in Google Cloud: see `docs/setup-google-sign-in.md`.

Decided against: Tamil/Hindi interface (owner: not needed for these users).

## Reminders for the owner

### Setup checklist (status as of 2026-12-10)

| Item | Status | What's left |
|---|---|---|
| Google sign-in and sign-up, local | ✅ Keys in `.env` (2026-12-10); server sends people to Google | Owner signs in once with a Google account listed as a **test user** to confirm. Click **Publish app** in Google Auth Platform to open it to everyone. |
| Google sign-in on the live server | ⏳ Later | Add redirect URI `https://YOUR-DOMAIN/api/v1/auth/google/callback` to the same Google client; put the same two keys in `.env.oci`. |
| Google Calendar sync | ⏳ Built and tested. Scopes `calendar.events` + `calendar.freebusy` added in Google (2026-12-10) | Check **Google Calendar API** is enabled and redirect URI `http://localhost:5173/api/v1/calendar/google/callback` is on the client (add the live one later); then a coach connects under My profile. Works for test users now; everyone else after Google's verification (needs the live `/privacy` URL). |
| Real email (Gmail) | ✅ Gmail App Password for `shouldispell@gmail.com` is in `.env.oci` (private, ignored by Git); a real test email was accepted by Gmail 2026-12-10. Locally the app still sends to **Mailpit** (http://localhost:8025) on purpose | Used automatically once the live server runs with `.env.oci`. Never put real values in `.env.oci.example`: that sample file goes to GitHub. |
| Razorpay keys | ⏳ | Test keys, then live keys (`docs/setup-razorpay.md`). |
| Screenshot checks | ✅ Full re-run done and reviewed 2026-12-10; pushed to GitHub | Re-run `npm run test:visual:update` after screen changes. |
| GitHub CI | Fix pushed 2026-12-10 (`13bc7ff`) | Confirm the run is green. |

### Hosting (status 2026-12-11)

- **Oracle Always Free:** the owner can't sign in. The Oracle Mobile Authenticator app crashes
  on open and the email code never arrives. **Next:** update the app (never uninstall or clear
  its data), then ask Oracle support to *reset MFA for the cloud account*. Don't create a
  second Oracle account. An API key is ready at `~/.oci/` (fingerprint `72:71:d0:…:21:dd`) and
  the OCI CLI is in `~/.oci/cli-venv`, for when access is back.
- **Owner wants no hosting cost.** Plan: the owner's sister (a student) gets the GitHub Student
  Pack, then the **DigitalOcean $200 / 12-month credit**. The account is in her name, and she
  should check the offer's terms allow a business site. A 2 GB server in Bangalore (about
  $12/month) fits the credit for a year. She invites the owner to her DigitalOcean team, and
  the owner keeps the API token in a local file, never in chat. Set a $5 billing alert.
- **Fallbacks:** Google Cloud's free e2-micro (1 GB, US only; leave out monitoring, add swap).
  Azure for Students ($100, no card). After the credit ends, move to Oracle (if recovered) or
  pay about ₹1,000/month.

### Launch day, in order (remind the owner when the live server is being set up)

1. ~~Decide the final name~~ ✅ TimeOkay (2026-12-10). Buy `timeokay.com` / `.in` early.
2. Buy the domain; create the Oracle server; fill `.env.oci` (keys, `LEGAL_*`, Gmail).
3. Google Cloud, same client: add the live redirect URIs
   `https://DOMAIN/api/v1/auth/google/callback` and `https://DOMAIN/api/v1/calendar/google/callback`,
   and the domain under **Branding → Authorised domains**.
4. **Google Auth Platform → Audience → Publish app** (owner decided 2026-12-10 to do this at
   launch). Sign-in then works for everyone at once (basic scopes, no review).
5. Request Google's verification for Calendar sync (sensitive scopes; needs the live homepage,
   `/privacy`, `/terms` and a short screen recording). Until approved: warning screen, 100 users.
6. Razorpay live keys and webhook to `https://DOMAIN/...` (`docs/setup-razorpay.md`).
7. Change the weak admin password; create the platform owner account; remove old test coaches.

**Google keys, where they come from** (Google Cloud → project **Meeting Scheduler** (rename the app to TimeOkay there: Branding → App name) → Google Auth
Platform → **Clients**). The **client secret is shown only once** when created: keep a copy in a
password manager. If lost, add a new secret on the same client and update `.env` / `.env.oci`.
Secrets never go in chat or Git.

- **Legal pages need your details and a lawyer's review before launch.** `/terms` and `/privacy`
  were written for India's DPDP Act 2023 and how this app actually handles data, but they are a
  starting point, not legal advice. Set `LEGAL_NAME`, `LEGAL_CONTACT_EMAIL` (privacy questions and
  grievances) and `LEGAL_ADDRESS` in `.env.oci`; when the terms change, update `TERMS_VERSION`.

- **Name: TimeOkay** (chosen 2026-12-10). Checked that day: no app or company of that name found
  in web search, and `timeokay.com`, `.in`, `.app`, `.co`, `.io` had no DNS records (very likely
  unregistered). **Register `timeokay.com` (and `.in`) soon** before someone else does, and consider
  an India trademark filing (classes 9 and 42) once revenue justifies it. Google Cloud: change the
  consent screen's App name to TimeOkay.

- **Professional email sender.** Verification codes come from `shouldispell@gmail.com` through
  Gmail for now and will often land in spam. Before real launch, move to a domain address with
  a transactional email service (for example Amazon SES, Resend or Postmark) and SPF, DKIM and
  DMARC set up.
- **Credentials to create** (never paste them into chat; put them in `.env` / `.env.oci`):
  - Gmail App Password for `shouldispell@gmail.com` (`SMTP_USER`, `SMTP_PASSWORD`).
  - Google sign-in client: ✅ created and in local `.env` (2026-12-10). See
    `docs/setup-google-sign-in.md`.
  - Razorpay test keys, then live keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
    `RAZORPAY_WEBHOOK_SECRET`). See `docs/setup-razorpay.md`.
- **Change the admin password** of `admin@chessacademy.com` (still a weak password).
- **Create your platform owner account** with
  `docker compose exec backend python -m app.cli create-platform-owner --email YOUR_EMAIL`.
- **Old test coach accounts** from early test runs are still active in the local database. For local testing, Thirumal Chess Academy was given 50 extra coach seats (recorded in the audit log); review this in the owner console.
- **Test owner account** `e2e-owner@example.com` exists only in the local database for automated tests; it is not your account.
