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
| **Twilio texting registration** (A2P 10DLC) | Lets the app text new callers the signup link | About $20 once ($4.50 registration + $15 review), then $1.50–$2/month, plus about 1.3¢ per text |
| **Google Calendar connection** | Puts bookings on her Google Calendar and hides times she's busy | Free |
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

## Step 5. Texting new callers (A2P 10DLC registration)

When someone who hasn't signed up calls, the call goes straight through to her as usual. After they hang up, the app texts them the signup link (with their phone number already filled in). When they sign up, that first call is attached to them and charged the next Monday with everything else.

US phone carriers require every business that texts from a regular phone number to register first. This is called **A2P 10DLC**. Texts from unregistered numbers get blocked. Calls are not affected, so everything else works while you wait.

**Which kind to pick:**
- **Sole Proprietor**: if she has no business tax ID (EIN) and files under her own SSN. Cheapest: $4.50 once, $15 review, then $2/month. Allows one texting number, which is all we need.
- **Low-Volume Standard**: if she has an EIN. $4.50 once, $15 review, then $1.50/month (pick the low-volume mixed campaign type).

**How long it takes:** registering the brand takes minutes. The review of what you'll be texting (the "campaign") takes **up to about a week**, sometimes longer if they ask for changes.

**Steps (in Twilio):**
1. **Messaging → Regulatory compliance → Onboarding** and start A2P 10DLC registration. Choose Sole Proprietor or Low-Volume Standard (see above).
2. Enter her name, address and email. For Sole Proprietor, Twilio texts a code to a mobile number, which can be her flip phone. Reply within 24 hours.
3. Create a **Messaging Service**, add the business number to it, and copy its ID (starts with `MG`) into Railway as `TWILIO_MESSAGING_SERVICE_SID`.
4. Register the campaign. Use these answers:
   - **Use case:** Customer care (or "Sole proprietor" if that's the only option).
   - **Description:** "Sends a one-time signup link to people who call [her name] for a coaching session, so they can set up billing. Occasionally sends a client their account link on request."
   - **How people opt in:** "The caller phones our business number. Before the call connects, a recorded message says we'll text a signup link after the call. Only callers receive texts."
   - **Sample message:** "Thanks for calling [her name]. To set up billing for your sessions, please sign up here (takes a minute): [link] Reply STOP to opt out."
   - **Privacy policy link:** `PUBLIC_URL/privacy` and **Terms link:** `PUBLIC_URL/terms` (the app already has both pages).
   - Opt-out (STOP) and help (HELP) replies are handled by Twilio automatically.
5. When Twilio shows the campaign as **Approved**, paste into Railway: `SMS_ENABLED` = `true`.

Until then, the dashboard still lists every caller who hasn't signed up, so you can send them the link another way.

## Step 6. Google Calendar (online booking)

Clients pick an open time on their account page (right after saving their card, and any time later). The booking goes onto her Google Calendar, and anything already on her calendar is hidden from clients so she's never double-booked. This step is free and takes about 15 minutes.

1. Go to console.cloud.google.com and sign in (her Google account, or yours, either works). Create a new project called "Call billing".
2. **APIs & Services → Library**: search "Google Calendar API" and press **Enable**.
3. **Google Auth Platform (OAuth consent screen)**: choose **External**, app name "Call billing", her email as support and contact email. Save.
4. On the **Audience** page press **Publish app** (status "In production"). This matters: if it stays "Testing", Google disconnects the calendar every 7 days.
5. **Clients → Create client → Web application**. Under **Authorized redirect URIs** add `PUBLIC_URL/admin/google/callback` (the dashboard's Setup page shows the exact address). Create.
6. Copy the **Client ID** and **Client secret** into Railway as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
7. On the dashboard open **Schedule → Connect Google Calendar** and sign in with **her** Google account. Google will say "Google hasn't verified this app": that's expected for a private app like this. Press **Advanced → Go to Call billing**, then allow access to the calendar.

Then set her hours on **Schedule → Hours and rules** (her usual weekly hours, session length, break between sessions, whether clients book only the day before or further ahead, the cancellation cutoff, her Zoom link and office address).

## Step 7. Check it

Open `PUBLIC_URL/admin`, log in, and open **Setup**: every line should have a ✅.

Then test: sign up as a client yourself using the signup link (with your phone), call the business number, let her answer and press a key, talk a minute, hang up. The call appears on the dashboard. **Run billing now** on the Overview charges you (in Stripe test mode it's pretend money).

## How she uses it day to day

- **Clients call the business number.** Her flip phone rings showing the client's number. She hears "Call from Jane, press any key to accept." She presses any key and talks. That's it.
- **Calling a client back:** she calls the business number from her own phone, enters her PIN then #, then the client's code (on the dashboard, e.g. `101`) then #, or a 10-digit number then #. The client sees the business number. You can also press **Call now** on a client's page: her phone rings, she presses a key, and the client is called.
- **New callers** (not signed up yet) go straight through. They hear one short sentence first ("after your call we'll text you a link to set up billing"), and after they hang up they get the signup link by text. Their calls wait on the dashboard under "Callers who haven't signed up" and are charged the Monday after they sign up. If someone never signs up, their calls stay listed there; you can press **Resend link**, assign the call to a client, or waive it.
- **Missed calls** go to voicemail; recordings show on the dashboard.
- **Booking:** clients pick an open time on their account page. By default they can only book the day before: on Monday they see Tuesday's open times, on Tuesday they see Wednesday's, and so on. You can change this on **Schedule → Hours and rules**. It appears on her Google Calendar and they get a confirmation email (with the business number to call, her Zoom link, or her address). They can cancel online up to the cutoff (24 hours before by default). For bookings made by phone, use **Schedule → Book for a client**.
- **Opening and closing times:** on **Schedule**, click any time to close it when something comes up, or click it again to reopen. **Close day** closes a whole day. **Add an extra time** opens a one-off time outside her usual hours. Her usual weekly hours are under **Hours and rules**.
- **In-person or Zoom sessions:** after a booked in-person or Zoom session, press **Bill this session** on the Schedule page (or add one by hand on the **In-person & Zoom** page). Phone sessions bill themselves from the call.
- **Every Monday at 8 am** clients are charged for last week and get an itemized receipt. Anyone whose card fails gets an email with a link to update it, and shows as unpaid on the dashboard. As soon as they update the card it's charged automatically.
- **Changing prices:** dashboard → **Rates** → add a new rate with the date it starts. The January 2027 prices are already in.
- **Free call or wrong length:** on **Calls**, change the minutes or press **Waive** any time before Monday's billing.

## Sending clients the signup link

The link is on the dashboard Overview: `PUBLIC_URL/join/<COACH_SLUG>`. Clients fill in name, email and the phone they'll call from, then save a card on Stripe's secure page. Nothing is charged at signup. Calls they made before signing up from that same phone are attached to them automatically and billed the next Monday (you can waive any of them on the Calls page). Once texting is approved, new callers get this link by text automatically, and a client's page on the dashboard has a **Text their link** button.
