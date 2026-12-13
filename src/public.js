import express from 'express';
import { html, raw, clientPage, icon } from './html.js';
import { normalizePhone, formatPhone } from './phone.js';
import { upsertClient } from './db.js';
import { money } from './pricing.js';
import { fmtDate, fmtDateTime } from './time.js';
import { startCardSetup, finishCardSetup, chargeItems, handleStripeEvent } from './billing.js';
import { config } from './config.js';
import { listSlots, createBooking, cancelBooking, canClientCancel, upcomingBookings, getSettings, getBooking, KIND_LABEL } from './booking.js';
import { fmtSlot, fmtTime, dayKey, fmtDay, zoneName } from './time.js';
import { howToJoin } from './emails.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const STATUS_TEXT = { paid: 'Paid', paid_outside: 'Paid', failed: 'Card declined', no_card: 'Waiting for card', pending: 'Pending', processing: 'Processing', void: 'Cancelled' };

function currentRates(db, coach) {
  const today = new Date().toISOString().slice(0, 10);
  return db.prepare(`SELECT * FROM rates WHERE coach_id=? ORDER BY kind DESC, effective_from`).all(coach.id)
    .filter((r, i, all) => {
      const next = all.find((x) => x.kind === r.kind && x.effective_from > r.effective_from && x.effective_from <= today);
      return !next; // keep the current rate and any future ones
    });
}

const dollars = (cents) => money(cents).replace(/\.00$/, '');
const RATE_LABEL = { phone: 'Phone session', in_person: 'In person or Zoom' };

function ratesList(db, coach) {
  const today = new Date().toISOString().slice(0, 10);
  return html`<div class="rates">${currentRates(db, coach).map((r) => html`<div class="rate"><div><b>${RATE_LABEL[r.kind]}</b>
${r.effective_from > today ? html`<span class="soon">From ${fmtDate(r.effective_from + 'T12:00:00Z', 'UTC')}</span>` : html`<span class="per">Current rate</span>`}</div>
<div class="num"><span class="price">${dollars(r.cents_per_block)}</span> <span class="per">per ${r.block_minutes} minutes</span></div></div>`)}</div>`;
}

export function publicRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();
  const form = express.urlencoded({ extended: false });

  r.get('/', (req, res) => res.redirect(`/join/${ctx.coach.slug}`));

  // ---------- one-time signup ----------
  function joinPage(coach, { error, values = {} } = {}) {
    return clientPage({ brand: ctx.coach.name,
      title: `Sign up – ${coach.name}`,
      kicker: `Sessions with ${coach.name}`,
      heading: 'Sign up once. Billing takes care of itself.',
      lede: 'Your sessions are billed by the minute and charged each Monday. No invoices to chase, no transfers to remember.',
      error,
      aside: html`<div class="hero-card"><div class="muted small" style="font-weight:700">How it works</div>
<div class="hc-row"><span class="hc-ic" style="background:var(--blue)">${icon('card', 18)}</span><div><b>Save your card once</b><span>On Stripe's secure page. Nothing is charged today.</span></div></div>
<div class="hc-row"><span class="hc-ic" style="background:var(--violet)">${icon('calendar', 18)}</span><div><b>Pick your times</b><span>Phone, Zoom or in person.</span></div></div>
<div class="hc-row"><span class="hc-ic" style="background:var(--green)">${icon('mail', 18)}</span><div><b>Monday receipt</b><span>Last week's sessions, itemized by email.</span></div></div></div>`,
      body: html`<div class="card"><h3>Rates</h3>${ratesList(db, coach)}<p class="muted small" style="margin:10px 0 0">Billed by the minute, rounded to the nearest minute.</p></div>
<form method="post" class="card"><h3>Your details</h3>
<label for="f-name">Full name</label><input id="f-name" name="name" autocomplete="name" required value="${values.name || ''}">
<label for="f-email">Email for receipts</label><input id="f-email" name="email" type="email" autocomplete="email" required value="${values.email || ''}">
<label for="f-phone">The phone number you call from</label><input id="f-phone" name="phone" type="tel" autocomplete="tel" required placeholder="(555) 123-4567" value="${values.phone || ''}">
<label class="check" style="margin:18px 0"><input type="checkbox" name="agree" required>
<span>I authorize ${coach.name} to charge my saved card weekly for sessions at the rates above.</span></label>
<button class="block">Continue to add card</button>
<p class="secure">${icon('lock', 15)} Next is Stripe's secure card page. Nothing is charged today. Then you can book your session times.</p></form>`,
    });
  }

  r.get('/join/:slug', (req, res) => {
    if (req.params.slug !== ctx.coach.slug) return res.status(404).send('Not found');
    if (req.query.session_id) return res.redirect(`/join/${req.params.slug}/done?session_id=${encodeURIComponent(req.query.session_id)}`);
    const phone = normalizePhone(req.query.phone);
    res.send(joinPage(ctx.coach, { error: req.query.cancelled ? 'Card not saved. You can try again below.' : null, values: { phone: phone ? formatPhone(phone) : '' } }));
  });

  r.post('/join/:slug', form, async (req, res) => {
    const coach = ctx.coach;
    if (req.params.slug !== coach.slug) return res.status(404).send('Not found');
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim();
    const phone = normalizePhone(req.body.phone);
    if (!name || !email.includes('@') || !phone) {
      return res.status(400).send(joinPage(coach, { error: 'Please enter your name, email, and a valid phone number.', values: req.body }));
    }
    if (!ctx.stripe) return res.status(503).send(joinPage(coach, { error: 'Card payments are not set up yet. Please try again later.', values: req.body }));
    const client = upsertClient(db, coach.id, { name, email, phone });
    try {
      res.redirect(303, await startCardSetup(ctx, client, `/portal/${client.portal_token}/card-done`));
    } catch (err) {
      console.error('Signup failed', err.message);
      res.status(502).send(joinPage(coach, { error: 'Something went wrong connecting to the payment page. Please try again.', values: req.body }));
    }
  });

  // ---------- privacy and terms (texting registration requires both) ----------
  r.get('/privacy', (req, res) => {
    const c = ctx.coach;
    res.send(clientPage({ brand: ctx.coach.name, title: `Privacy – ${c.name}`, kicker: c.name, heading: 'Privacy policy', body: html`<div class="card">
<p>We collect your name, email, phone number, the times and lengths of calls with ${c.name}, and in-person or Zoom sessions, so we can bill you for sessions.</p>
<p>Card details are entered on Stripe's secure page and stored by Stripe, not on this site. Calls are connected through Twilio. Emails are sent through our email provider.</p>
<p>We use your phone number to match your calls to your account and, if you call before signing up, to text you a signup link. We do not sell or share your information, and mobile phone numbers and texting consent are never shared with third parties for marketing.</p>
<p>To see or delete your information, reply to any receipt email.</p></div>` }));
  });

  r.get('/terms', (req, res) => {
    const c = ctx.coach;
    res.send(clientPage({ brand: ctx.coach.name, title: `Terms – ${c.name}`, kicker: c.name, heading: 'Terms', body: html`<div class="card">
<p><b>Billing.</b> Sessions are billed by the minute at the rates on the signup page, rounded to the nearest minute. Each Monday your saved card is charged for the previous week and you get an itemized receipt by email. Calls made before you signed up, from the phone number you sign up with, are included in your first charge.</p>
<p><b>Text messages.</b> If you call ${c.name} before signing up, you'll get one text with a signup link, and we may text you your account link if you ask. Message frequency varies and is low. Message and data rates may apply. Reply STOP to opt out, HELP for help.</p>
<p><b>Questions</b> about a charge: reply to any receipt email.</p></div>` }));
  });

  // ---------- client portal (private link) ----------
  const byToken = (t) => db.prepare('SELECT * FROM clients WHERE portal_token=?').get(t);

  r.get('/portal/:token', (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    const coach = ctx.coach;
    const charges = db.prepare(`SELECT * FROM charges WHERE client_id=? AND status!='void' ORDER BY created_at DESC LIMIT 52`).all(client.id);
    const unpaid = charges.filter((c) => ['failed', 'no_card'].includes(c.status));
    const range = (c) => `${fmtDate(c.period_start, coach.timezone)} – ${fmtDate(new Date(new Date(c.period_end) - 1).toISOString(), coach.timezone)}`;
    res.send(clientPage({ brand: ctx.coach.name,
      title: `Your account – ${coach.name}`,
      kicker: `Your sessions with ${coach.name}`,
      lede: 'Your sessions, card and receipts in one place.',
      aside: (() => {
        const s = getSettings(db, coach.id);
        if (!s.enabled) return '';
        const next = upcomingBookings(db, coach.id, client.id)[0];
        return html`<div class="hero-card"><div class="muted small" style="font-weight:700">Next session</div>
${next ? html`<div class="hc-row"><span class="hc-ic" style="background:var(--violet)">${icon('calendar', 18)}</span><div><b>${fmtSlot(next.starts_at, coach.timezone)}</b><span>${KIND_LABEL[next.kind]} · ${s.slotMinutes} minutes</span></div></div>`
    : html`<div class="hc-row"><span class="hc-ic" style="background:var(--grey)">${icon('calendar', 18)}</span><div><b>Nothing booked yet</b><span>Pick a time that suits you.</span></div></div>`}
<a class="btn" href="/portal/${client.portal_token}/book">${icon('calendar', 16)} Book a time</a></div>`;
      })(),
      heading: `Hi ${client.name.split(' ')[0]}`,
      flash: req.query.saved ? 'Your card is saved. Thank you!' : req.query.booked ? 'You are booked. A confirmation is on its way to your email.' : req.query.cancelledBooking ? 'Your session was cancelled.' : null,
      error: req.query.cancelled ? 'Your card was not changed.' : req.query.err || null,
      body: html`${unpaid.length ? html`<div class="flash err"><b>${money(unpaid.reduce((s, c) => s + c.amount_cents, 0))} is unpaid.</b> Update your card below and it will be charged right away.</div>` : ''}
<div class="card"><div class="cardline"><div class="cardchip"><div class="chip">${client.card_last4 ? (client.card_brand || 'card').slice(0, 4).toUpperCase() : '—'}</div>
<div><b>${client.card_last4 ? `${cap(client.card_brand || 'card')} ending ${client.card_last4}` : 'No card saved yet'}</b><div class="muted small">Charged each Monday for the week before</div></div></div>
<form method="post" action="/portal/${client.portal_token}/card"><button class="${client.card_last4 && !unpaid.length ? 'ghost' : ''}">${client.card_last4 ? 'Update card' : 'Add card'}</button></form></div>
<p class="muted small" style="margin:14px 0 0">Phone on file: <b class="nowrap">${formatPhone(client.phone)}</b>. Please call from this number so your sessions are matched to you.</p></div>
${bookingsBlock(client)}
<h2>Receipts</h2>
${charges.length ? charges.map((c) => html`<div class="card receipt"><div class="receipt-head"><div><b>${range(c)}</b></div>
<div><span class="amt">${money(c.amount_cents)}</span> <span class="pill ${c.status}">${STATUS_TEXT[c.status]}</span></div></div>
<table class="stack"><tr><th>Date</th><th>Session</th><th class="num">Minutes</th><th class="num">Amount</th></tr>
${chargeItems(db, c.id).map((i) => html`<tr><td class="nowrap">${fmtDateTime(i.occurred_at, coach.timezone)}</td><td>${i.description}</td><td class="num">${i.minutes}</td><td class="num">${money(i.amount_cents)}</td></tr>`)}
</table></div>`) : html`<div class="empty">No charges yet. Your first receipt arrives the Monday after your first session.</div>`}`,
    }));
  });

  // ---------- booking ----------
  function bookingsBlock(client) {
    const s = getSettings(db, ctx.coach.id);
    if (!s.enabled) return '';
    const list = upcomingBookings(db, ctx.coach.id, client.id);
    return html`<div class="top" style="margin:30px 0 12px;align-items:center"><h2 style="margin:0">Your sessions</h2>
<a class="btn small" href="/portal/${client.portal_token}/book">${icon('calendar', 16)} Book a time</a></div>
${list.length ? html`<div class="card">${list.map((b) => html`<div class="bookline"><div><b>${fmtSlot(b.starts_at, ctx.coach.timezone)}</b>
<div class="muted small">${KIND_LABEL[b.kind]} · ${howToJoin(ctx.coach, b, s)}</div></div>
${canClientCancel(db, ctx.coach.id, b) ? html`<form method="post" action="/portal/${client.portal_token}/bookings/${b.id}/cancel" onsubmit="return confirm('Cancel this session?')"><button class="small danger">Cancel</button></form>` : html`<span class="muted small">Call to change</span>`}</div>`)}</div>`
    : html`<div class="empty">No upcoming sessions. <a href="/portal/${client.portal_token}/book">Pick a time</a></div>`}`;
  }

  r.get('/portal/:token/book', async (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    const coach = ctx.coach;
    const s = getSettings(db, coach.id);
    if (!s.enabled) return res.redirect(`/portal/${client.portal_token}`);
    const slots = await listSlots(ctx, {});
    const days = new Map();
    for (const sl of slots) {
      const k = dayKey(sl.start, coach.timezone);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(sl);
    }
    res.send(clientPage({ brand: ctx.coach.name,
      title: `Book a time – ${coach.name}`,
      kicker: req.query.welcome ? 'Your card is saved. One more step' : `Sessions with ${coach.name}`,
      heading: 'Pick a time',
      lede: s.bookAhead === 'next_day'
        ? `Sessions are ${s.slotMinutes} minutes. Each day you can book tomorrow's open times. Times are shown in ${zoneName(coach.timezone)}.`
        : `Sessions are ${s.slotMinutes} minutes. Times are shown in ${zoneName(coach.timezone)}.`,
      error: req.query.err || null,
      body: html`<form method="post" class="card">
<h3>Type of session</h3><div class="kinds">${s.kinds.map((k, i) => html`<label class="kind"><input type="radio" name="kind" value="${k}" ${i === 0 ? raw('checked') : ''}><span>${KIND_LABEL[k]}</span></label>`)}</div>
<h3 style="margin-top:22px">Open times</h3>
${days.size ? [...days.entries()].map(([day, list]) => html`<div class="day"><div class="dayname">${fmtDay(day)}</div><div class="slots">
${list.map((sl) => html`<label class="slot"><input type="radio" name="starts_at" value="${sl.start}" required><span data-utc="${sl.start}">${fmtTime(sl.start, coach.timezone)}</span></label>`)}</div></div>`)
  : s.bookAhead === 'next_day'
    ? html`<div class="empty">No open times tomorrow. Tomorrow's times open here each day, so please check back tomorrow, or call to book.</div>`
    : html`<div class="empty">No open times in the next ${s.windowDays} days. Please call to book.</div>`}
<p class="muted small" id="tzhint" hidden></p>
${days.size ? html`<button class="block" style="margin-top:18px">Book this time</button>` : ''}
<p style="text-align:center;margin:14px 0 0"><a href="/portal/${client.portal_token}" class="small">${req.query.welcome ? 'Skip for now' : 'Back to my account'}</a></p></form>
<script>{const z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(z&&z!==${raw(JSON.stringify(coach.timezone))}){const f=new Intl.DateTimeFormat([], {hour:'numeric',minute:'2-digit'});for(const e of document.querySelectorAll('[data-utc]'))e.title='Your time: '+f.format(new Date(e.dataset.utc));const h=document.getElementById('tzhint');h.hidden=false;h.textContent='Times are in ${raw(zoneName(coach.timezone))}. Hover or long-press a time to see it in your own time zone.';}}</script>`,
    }));
  });

  r.post('/portal/:token/book', express.urlencoded({ extended: false }), async (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    try {
      await createBooking(ctx, { clientId: client.id, startsAt: String(req.body.starts_at || ''), kind: String(req.body.kind || '') });
      res.redirect(303, `/portal/${client.portal_token}?booked=1`);
    } catch (err) {
      res.redirect(303, `/portal/${client.portal_token}/book?err=${encodeURIComponent(err.message)}`);
    }
  });

  r.post('/portal/:token/bookings/:id/cancel', async (req, res) => {
    const client = byToken(req.params.token);
    const b = client ? getBooking(db, Number(req.params.id)) : null;
    if (!b || b.client_id !== client.id) return res.status(404).send('Not found');
    try {
      await cancelBooking(ctx, b.id);
      res.redirect(303, `/portal/${client.portal_token}?cancelledBooking=1`);
    } catch (err) {
      res.redirect(303, `/portal/${client.portal_token}?err=${encodeURIComponent(err.message)}`);
    }
  });

  r.post('/portal/:token/card', async (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    if (!ctx.stripe) return res.status(503).send('Card payments are not set up yet.');
    res.redirect(303, await startCardSetup(ctx, client, `/portal/${client.portal_token}/card-done`));
  });

  r.get('/portal/:token/card-done', async (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    if (req.query.cancelled || !req.query.session_id) return res.redirect(`/portal/${client.portal_token}?cancelled=1`);
    const firstCard = !client.stripe_payment_method_id;
    await finishCardSetup(ctx, String(req.query.session_id));
    const booking = getSettings(db, ctx.coach.id).enabled;
    res.redirect(firstCard && booking ? `/portal/${client.portal_token}/book?welcome=1` : `/portal/${client.portal_token}?saved=1`);
  });

  // ---------- Stripe webhook ----------
  r.post('/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    if (!ctx.stripe || !config.stripe.webhookSecret) return res.status(503).send('Stripe not configured');
    let event;
    try {
      event = ctx.stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), config.stripe.webhookSecret);
    } catch (err) {
      return res.status(400).send(`Webhook error: ${err.message}`);
    }
    await handleStripeEvent(ctx, event);
    res.json({ received: true });
  });

  return r;
}
