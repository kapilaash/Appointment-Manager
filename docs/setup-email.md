# Email sending (verification codes, invitations, alerts)

## For now: `shouldispell@gmail.com` through Gmail

Verification codes and alerts are sent from `shouldispell@gmail.com`. Expect some messages to
land in **spam**: tell people to check there. Gmail allows roughly 500 messages a day.

1. Sign in to `shouldispell@gmail.com` → <https://myaccount.google.com/security>.
2. Turn on **2-Step Verification** (required for app passwords).
3. Open <https://myaccount.google.com/apppasswords>, create one named "Infinity Scheduler", and
   copy the 16-character password (without spaces).
4. Put these in `.env.oci` on the server (never in chat or Git):

   ```
   EMAIL_ENABLED=true
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USE_TLS=true
   SMTP_USER=shouldispell@gmail.com
   SMTP_PASSWORD=the16characterpassword
   MAIL_FROM=shouldispell@gmail.com
   MAIL_FROM_NAME=Infinity Scheduler
   PLATFORM_OWNER_EMAIL=shouldispell@gmail.com
   ```

Locally, Docker sends everything to Mailpit (<http://localhost:8025>) instead, so nothing
reaches real inboxes while testing.

## Before real launch: a professional sender (reminder)

Move to an address on your own domain (e.g. `no-reply@infinityscheduler.com`) with a
transactional email service such as Amazon SES, Resend or Postmark, and set up SPF, DKIM and
DMARC records. Messages then reach inboxes reliably and look trustworthy. Only the `SMTP_*` and
`MAIL_FROM` values change.
