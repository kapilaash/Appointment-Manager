# Set up "Sign in with Google"

Takes about 15 minutes, once. Until it's done, the Google buttons are hidden and people use
email + password with an emailed code.

1. Open <https://console.cloud.google.com/>, signed in with the Google account that will own
   the app (ideally a dedicated one, not a personal account).
2. Create a project, e.g. **Meeting Scheduler** (top bar → project picker → New project).
3. **Google Auth Platform** (search for it in the top bar; older consoles call it
   **APIs & Services → OAuth consent screen**) → **Get started**:
   - User type **External** → Create.
   - App name **Meeting Scheduler**, support email, developer contact email.
   - Scopes: add only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
     (these are "non-sensitive", so Google doesn't need to review the app).
   - Add your site's domain under **Authorised domains** when you have one.
   - **Audience → Test users**: add your own Gmail and any testers. While the app is in
     "Testing", only these people can sign in. Click **Publish app** when you're ready for the
     public (with only these three scopes, Google doesn't need to review it).
4. **Clients → Create client** (older consoles: **Credentials → Create credentials → OAuth
   client ID**):
   - Application type **Web application**, name e.g. "Meeting Scheduler web".
   - **Authorised redirect URIs** (exactly, no trailing slash):
     - local: `http://localhost:5173/api/v1/auth/google/callback`
     - live: `https://YOUR-DOMAIN/api/v1/auth/google/callback`
   - Create, then copy the **Client ID** (ends in `.apps.googleusercontent.com`) and the
     **Client secret** (starts with `GOCSPX-`). **The secret is shown only once**: copy it or
     click **Download JSON** now, and keep it in a password manager. If it's lost, add a new
     secret on the same client and update `.env` / `.env.oci`.
5. Put them in `.env` (local) or `.env.oci` (server) — never in chat or Git:

   ```
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   ```

6. Restart: `docker compose up -d backend worker`. The sign-in and registration pages now show
   **Continue with Google**.

How it's protected: authorization code flow with PKCE, random `state` and `nonce` checked on
return, and only Google-verified email addresses are accepted. People with two-step sign-in
still use their password and code.

## Google Calendar sync (optional, same Google project)

Staff can connect their own Google Calendar from **My profile → Google Calendar**: their
bookings appear there (requests as "tentative"), and times they're busy in Google can't be
booked. It uses the same client ID and secret as sign-in.

1. **APIs & Services → Library → Google Calendar API → Enable**.
2. **OAuth consent screen → Scopes**: add `.../auth/calendar.events` and
   `.../auth/calendar.freebusy`. These are *sensitive* scopes: while the app is in "Testing",
   only listed test users can connect; to let everyone connect, submit the app for Google's
   verification (a short review with a privacy policy link: use `https://YOUR-DOMAIN/privacy`).
3. **Credentials → your OAuth client → Authorised redirect URIs**, add:
   - local: `http://localhost:5173/api/v1/calendar/google/callback`
   - live: `https://YOUR-DOMAIN/api/v1/calendar/google/callback`
4. Restart the backend and worker.

How it's protected: the calendar access is stored encrypted, only events and free/busy times
are requested (not the whole calendar), people can disconnect at any time (access is revoked
with Google), and if Google is unreachable bookings simply carry on without it.
