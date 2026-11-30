# Set up Razorpay for Premium plans

Until Razorpay is set up, organisations can still ask to upgrade: the request reaches you in the
owner console, and you move them to a plan by hand (Owner console → organisation → Change plan).

## 1. Test mode first

1. Create an account at <https://dashboard.razorpay.com/> and stay in **Test mode** (toggle at
   the top).
2. **Settings → API Keys → Generate test key**. Copy the Key ID (`rzp_test_...`) and Key Secret.
3. **Subscriptions → Plans → Create plan**: e.g. "Infinity Scheduler Premium", monthly, the
   price you want. Copy the plan id (`plan_...`).
4. In the app: **Owner console → Plans → Premium**: set the same price and paste the Razorpay
   plan id. (Keep the price here and in Razorpay the same.)
5. **Settings → Webhooks → Add new webhook**:
   - URL: `https://YOUR-DOMAIN/api/v1/billing/razorpay/webhook` (Razorpay can't reach
     `localhost`; webhooks work once the app is online).
   - Secret: a long random value (e.g. from `openssl rand -hex 32`); keep a copy.
   - Events: `subscription.authenticated`, `subscription.activated`, `subscription.charged`,
     `subscription.pending`, `subscription.halted`, `subscription.cancelled`,
     `subscription.completed`, `subscription.resumed`.
6. Put the keys in `.env` / `.env.oci` (never in chat or Git):

   ```
   RAZORPAY_KEY_ID=rzp_test_...
   RAZORPAY_KEY_SECRET=...
   RAZORPAY_WEBHOOK_SECRET=...
   ```

7. Restart the backend. An organisation admin can now choose **Organisation → Plan → Upgrade**,
   pay with Razorpay's test cards/UPI, and the organisation moves to Premium.

## 2. Going live

Complete Razorpay's business verification (KYC), generate **live** keys, create the same plan in
live mode, update the plan id in the owner console, add the webhook again in live mode, and
replace the three values in `.env.oci`.

## How it's protected

Card and UPI details are entered only in Razorpay's window. The server trusts a payment only
after verifying Razorpay's HMAC-SHA256 signatures (checkout result and every webhook), and
stores each webhook event once, so Razorpay's retries are never applied twice. When renewals
stop (halted, cancelled, completed), the organisation returns to the Free plan; nobody is removed,
but new admins/coaches can't be added beyond the Free limits.
