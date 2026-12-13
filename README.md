# Call billing

Logs a coach's phone sessions through a Twilio business number and charges clients' saved cards weekly with Stripe.

**Non-technical setup guide: [SETUP.md](SETUP.md).**

## How it works

- **Incoming calls**: clients call the business number → it rings the coach's own phone showing the client's number. She hears "Call from Jane, press any key to accept"; the session clock starts when she presses a key (so her phone's voicemail is never billed). Unanswered calls go to a Twilio voicemail listed on the dashboard. Unknown numbers are still put through, and flagged on the dashboard until assigned to a client (or until that person signs up).
- **Calling a client back**: (a) from any phone she calls the business number from her own phone, optionally enters a PIN, then a client code (e.g. `101#`) or a 10-digit number; or (b) "Call now" on the dashboard rings her phone, she presses a key, then the client is called. Either way the client sees the business number and the call is logged and billed.
- **Rounding**: nearest minute. **Price** = minutes × (block price ÷ block minutes), using the rate in effect on the local date of the session. Rates (phone, in-person/Zoom) have effective dates and are editable on the dashboard. Defaults: phone $150/45 min, in-person/Zoom $180/45 min; from 2027-01-01 phone $180/45, in-person/Zoom $200/45.
- **Signup**: `/join/<slug>` collects name, email, phone and consent, then Stripe Checkout in setup mode (a SetupIntent) saves the card. Each client gets a private portal link (`/portal/<token>`) to update their card and see itemized receipts.
- **Billing**: every Monday from `BILLING_HOUR` (coach time zone) the app charges each client for all unbilled items before this Monday 00:00 (one off-session PaymentIntent per client per week) and emails an itemized receipt. Declined or missing card → charge marked unpaid on the dashboard and the client is emailed a link to update the card; updating the card retries their unpaid charges automatically. Runs are recorded per week so a week is never billed twice; if the server was down on Monday it catches up on restart.
- **Online booking**: weekly hours per weekday ("10:00-13:00, 14:00-18:00"), 45-min sessions with a 15-min break. By default clients can only book the day before (each day, tomorrow's open times are offered); a "further ahead" mode uses notice/window cutoffs instead. Cancel cutoff editable. Clients book from their portal (`/portal/<token>/book`, offered right after first card save); the coach opens/closes single slots or whole days, adds extra times, and books on a client's behalf. Google Calendar (OAuth, refresh token encrypted with SESSION_SECRET): bookings become events, free/busy hides busy times. Confirmation/cancellation emails. Booked in-person/Zoom sessions are billed with one click.
- **Dashboard** (`/admin`): unpaid charges (retry / paid another way / forgive), unknown callers, what will be billed next Monday, all calls (edit minutes, waive, assign), clients, manual in-person/Zoom sessions, charges, rates, setup checklist.
- **Texting new callers**: a caller who isn't a client goes straight through (after a one-sentence notice). When the call ends the app texts them the signup link with their phone prefilled (once automatically; resend from the dashboard). Signing up with that phone attaches their earlier calls, which are billed the next Monday. Calls from people who never sign up stay on the dashboard. Needs Twilio A2P 10DLC approval; off until `SMS_ENABLED=true`. `/privacy` and `/terms` pages exist for the registration. Receipts and card problems still go by email (Resend HTTPS API or SMTP).

## Stack

Node 20+, Express, SQLite (better-sqlite3), server-rendered HTML, no build step. Tests: `npm test` (Node's built-in runner, fakes for Twilio/Stripe).

```
src/server.js     startup, wiring
src/voice.js      Twilio webhooks: forwarding, screening, voicemail, call-out, click-to-call
src/billing.js    weekly run, Stripe charges, card setup, webhook handling
src/public.js     client signup, client portal, Stripe webhook route
src/admin.js      dashboard
src/db.js         schema (every table has coach_id, ready for multiple coaches)
src/pricing.js    rounding, rates
src/scheduler.js  Monday billing check every 10 minutes
src/sms.js        signup-link texts
src/booking.js    hours, slots, bookings
src/google.js     Google Calendar (OAuth, free/busy, events)
```

## Run locally

```
npm install
ADMIN_PASSWORD=test SESSION_SECRET=dev-secret-dev-secret TWILIO_VALIDATE_SIGNATURES=false npm run dev
```
Open http://localhost:3000/admin. Without Stripe/email keys, card steps are disabled and emails are printed to the console.

## Multi-coach later

All rows carry `coach_id`; the single coach is created from env vars at startup. To go multi-coach: add coach accounts/login, look up the coach by the dialed `To` number in `voice.js` (`coachFor`), scope admin queries by the logged-in coach, and use Stripe Connect for payouts.
