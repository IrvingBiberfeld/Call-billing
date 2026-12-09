# Setup guide (plain English)

This is the step-by-step to get the call billing app live. You only do this once. Nothing here needs coding.
Wherever it says "paste into Railway", that means: Railway → your project → the app → **Variables** → **New Variable**.
Never paste passwords or keys into chat or email.

## What you're setting up, and what it costs

| Piece | What it does | Cost |
|---|---|---|
| **Railway** (railway.com) | Runs the app 24/7 and keeps its data | $5/month (Hobby plan; a small app like this fits inside it) |
| **Twilio** (you have a trial) | The business phone number; forwards calls to her flip phone | ~$1.15/month for the number, plus about 2¢ per minute of call (a 45‑minute session costs about $1) |
| **Stripe** | Saves clients' cards and charges them | No monthly fee; about 2.9% + 30¢ per charge |
| **Resend** (resend.com) | Sends receipts and "update your card" emails | Free up to 3,000 emails/month |
| **A web domain** (e.g. from Cloudflare or Namecheap) | Needed so emails come from a real address like billing@herbusiness.com | About $10–15/year |

Twilio's trial won't work for real clients (callers hear a trial message and only pre-approved numbers can be called), so the Twilio account needs to be upgraded by adding a payment card.

## Step 1. Railway (hosting)

1. Sign up at railway.com with your GitHub account and choose the Hobby plan.
2. **New Project → Deploy from GitHub repo →** pick `call-billing`.
3. In the app, open **Settings → Networking → Generate Domain**. Copy the address it gives you (like `https://call-billing-production.up.railway.app`). That's your `PUBLIC_URL`.
4. Right-click the app → **Attach volume**, mount path `/data`. This is where the call log and billing records are stored.
5. Paste into Railway:
   - `PUBLIC_URL` = the address from step 3
   - `DATA_DIR` = `/data`
   - `ADMIN_PASSWORD` = a password you'll use to log into the dashboard
   - `SESSION_SECRET` = any long random string (mash the keyboard for 40+ characters)
   - `COACH_NAME` = her name as clients should see it
   - `COACH_SLUG` = a short word for the signup link, e.g. her first name
   - `COACH_EMAIL` = her email
   - `COACH_PHONE` = her flip phone number, like `+15551234567`
   - `COACH_TIMEZONE` = `America/New_York` (or `America/Chicago`, `America/Denver`, `America/Los_Angeles`)
   - `OUTBOUND_PIN` = a 4-digit PIN she'll type before calling clients out (stops anyone faking her number)

## Step 2. Twilio (the phone number)

1. In Twilio: **Upgrade** the account (adds a card).
2. **Phone Numbers → Buy a number**, pick a local US number with Voice.
3. Open the number → **Voice configuration → A call comes in → Webhook**, paste `PUBLIC_URL/twilio/voice` (the dashboard's Setup page shows the exact address), method **HTTP POST**. Save.
4. Paste into Railway: `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` (Twilio home page → Account info) and `TWILIO_PHONE_NUMBER` (the number you bought, like `+15559876543`).

## Step 3. Stripe (cards)

1. Create an account at stripe.com and fill in the business details (her name, bank account for payouts).
2. **Developers → API keys**: copy the **Secret key** into Railway as `STRIPE_SECRET_KEY`.
   Tip: use the **test mode** key first (starts with `sk_test_`) to try everything with Stripe's test card `4242 4242 4242 4242`, then switch to the live key.
3. **Developers → Webhooks → Add endpoint**: paste `PUBLIC_URL/stripe/webhook`, choose events `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`. Copy its **Signing secret** into Railway as `STRIPE_WEBHOOK_SECRET`.

## Step 4. Email (Resend)

1. Buy a domain if she doesn't have one.
2. Sign up at resend.com → **Domains → Add domain**, and follow its instructions to add the records at your domain company.
3. **API Keys → Create**; paste into Railway as `RESEND_API_KEY`.
4. Paste into Railway: `EMAIL_FROM` = `Her Name <billing@yourdomain.com>`, `EMAIL_REPLY_TO` = her real email, `ADMIN_EMAIL` = your email (you'll get a summary every Monday).

## Step 5. Check it

Open `PUBLIC_URL/admin`, log in, and open **Setup**: every line should have a ✅.

Then test: sign up as a client yourself using the signup link (with your phone), call the business number, let her answer and press a key, talk a minute, hang up. The call appears on the dashboard. **Run billing now** on the Overview charges you (in Stripe test mode it's pretend money).

## How she uses it day to day

- **Clients call the business number.** Her flip phone rings showing the client's number. She hears "Call from Jane, press any key to accept." She presses any key and talks. That's it.
- **Calling a client back:** she calls the business number from her own phone, enters her PIN then #, then the client's code (on the dashboard, e.g. `101`) then #, or a 10-digit number then #. The client sees the business number. You can also press **Call now** on a client's page: her phone rings, she presses a key, and the client is called.
- **Missed calls** go to voicemail; recordings show on the dashboard.
- **In-person or Zoom sessions:** add them on the dashboard's **Sessions** page.
- **Every Monday at 8 am** clients are charged for last week and get an itemized receipt. Anyone whose card fails gets an email with a link to update it, and shows as unpaid on the dashboard. As soon as they update the card it's charged automatically.
- **Changing prices:** dashboard → **Rates** → add a new rate with the date it starts. The January 2027 prices are already in.
- **Free call or wrong length:** on **Calls**, change the minutes or press **Waive** any time before Monday's billing.

## Sending clients the signup link

The link is on the dashboard Overview: `PUBLIC_URL/join/<COACH_SLUG>`. Clients fill in name, email and the phone they'll call from, then save a card on Stripe's secure page. Nothing is charged at signup. Calls they made before signing up from that same phone are attached to them automatically and billed the next Monday (you can waive any of them on the Calls page).
