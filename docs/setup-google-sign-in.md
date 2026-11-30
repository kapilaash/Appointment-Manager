# Set up "Sign in with Google"

Takes about 15 minutes, once. Until it's done, the Google buttons are hidden and people use
email + password with an emailed code.

1. Open <https://console.cloud.google.com/>, signed in with the Google account that will own
   the app (ideally a dedicated one, not a personal account).
2. Create a project, e.g. **Infinity Scheduler** (top bar → project picker → New project).
3. **APIs & Services → OAuth consent screen**:
   - User type **External** → Create.
   - App name **Infinity Scheduler**, support email, developer contact email.
   - Scopes: add only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
     (these are "non-sensitive", so Google doesn't need to review the app).
   - Add your site's domain under **Authorised domains** when you have one.
   - Click **Publish app** when you're ready for the public (while "Testing", only listed test
     users can sign in).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type **Web application**, name e.g. "Infinity Scheduler web".
   - **Authorised redirect URIs** (exactly, no trailing slash):
     - local: `http://localhost:5173/api/v1/auth/google/callback`
     - live: `https://YOUR-DOMAIN/api/v1/auth/google/callback`
   - Create, then copy the **Client ID** and **Client secret**.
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
