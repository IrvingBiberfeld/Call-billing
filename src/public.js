import express from 'express';
import { html, page } from './html.js';
import { normalizePhone, formatPhone } from './phone.js';
import { upsertClient } from './db.js';
import { money, describeRate } from './pricing.js';
import { fmtDate, fmtDateTime } from './time.js';
import { startCardSetup, finishCardSetup, chargeItems, handleStripeEvent } from './billing.js';
import { config } from './config.js';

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

function ratesList(db, coach) {
  const today = new Date().toISOString().slice(0, 10);
  return html`<ul>${currentRates(db, coach).map((r) => html`<li>${r.kind === 'phone' ? 'Phone' : 'In person or Zoom'}: ${describeRate(r)}
    (billed by the minute)${r.effective_from > today ? html` <span class="muted">from ${fmtDate(r.effective_from + 'T12:00:00Z', 'UTC')}</span>` : ''}</li>`)}</ul>`;
}

export function publicRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();
  const form = express.urlencoded({ extended: false });

  r.get('/', (req, res) => res.redirect(`/join/${ctx.coach.slug}`));

  // ---------- one-time signup ----------
  function joinPage(coach, { error, values = {} } = {}) {
    return page({
      title: `Sign up – ${coach.name}`,
      error,
      body: html`<h1>Sessions with ${coach.name}</h1>
<p>Sign up once so your phone sessions are billed automatically. Each Monday your saved card is charged for the
previous week's sessions, and you get an itemized receipt by email.</p>
<div class="card">${ratesList(db, coach)}<p class="muted">Calls are rounded to the nearest minute.</p></div>
<form method="post" class="card">
<label>Full name</label><input name="name" required value="${values.name || ''}">
<label>Email (for receipts)</label><input name="email" type="email" required value="${values.email || ''}">
<label>The phone number you call from</label><input name="phone" type="tel" required placeholder="(555) 123-4567" value="${values.phone || ''}">
<p><label style="font-weight:normal"><input type="checkbox" name="agree" required style="width:auto">
I authorize ${coach.name} to charge my saved card weekly for sessions at the rates above.</label></p>
<button>Continue to add card</button>
<p class="muted">Next you'll enter your card on a secure Stripe page. Nothing is charged today.</p></form>`,
    });
  }

  r.get('/join/:slug', (req, res) => {
    if (req.params.slug !== ctx.coach.slug) return res.status(404).send('Not found');
    if (req.query.session_id) return res.redirect(`/join/${req.params.slug}/done?session_id=${encodeURIComponent(req.query.session_id)}`);
    res.send(joinPage(ctx.coach, { error: req.query.cancelled ? 'Card not saved. You can try again below.' : null }));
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

  // ---------- client portal (private link) ----------
  const byToken = (t) => db.prepare('SELECT * FROM clients WHERE portal_token=?').get(t);

  r.get('/portal/:token', (req, res) => {
    const client = byToken(req.params.token);
    if (!client) return res.status(404).send('Not found');
    const coach = ctx.coach;
    const charges = db.prepare(`SELECT * FROM charges WHERE client_id=? AND status!='void' ORDER BY created_at DESC LIMIT 52`).all(client.id);
    const unpaid = charges.filter((c) => ['failed', 'no_card'].includes(c.status));
    res.send(page({
      title: `Your account – ${coach.name}`,
      flash: req.query.saved ? 'Your card is saved. Thank you!' : null,
      error: req.query.cancelled ? 'Card was not changed.' : null,
      body: html`<h1>Hi ${client.name}</h1><p class="muted">Your account for sessions with ${coach.name}</p>
${unpaid.length ? html`<div class="flash err">You have ${money(unpaid.reduce((s, c) => s + c.amount_cents, 0))} unpaid. Update your card and we'll charge it right away.</div>` : ''}
<div class="card"><b>Card on file:</b> ${client.card_last4 ? `${cap(client.card_brand || 'card')} ending ${client.card_last4}` : 'none yet'}
<form method="post" action="/portal/${client.portal_token}/card" style="margin-top:10px"><button>${client.card_last4 ? 'Update card' : 'Add card'}</button></form>
<p class="muted">Phone on file: ${formatPhone(client.phone)}. Please call from this number so your sessions are matched to you.</p></div>
<h2>Receipts</h2>
${charges.length ? charges.map((c) => html`<div class="card"><b>${fmtDate(c.period_start, coach.timezone)} – ${fmtDate(new Date(new Date(c.period_end) - 1).toISOString(), coach.timezone)}</b>
 · ${money(c.amount_cents)} · <span class="pill ${c.status}">${STATUS_TEXT[c.status]}</span>
<table style="margin-top:8px"><tr><th>Date</th><th>Session</th><th class="num">Minutes</th><th class="num">Amount</th></tr>
${chargeItems(db, c.id).map((i) => html`<tr><td>${fmtDateTime(i.occurred_at, coach.timezone)}</td><td>${i.description}</td><td class="num">${i.minutes}</td><td class="num">${money(i.amount_cents)}</td></tr>`)}
</table></div>`) : html`<p class="muted">No charges yet.</p>`}`,
    }));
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
    await finishCardSetup(ctx, String(req.query.session_id));
    res.redirect(`/portal/${client.portal_token}?saved=1`);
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
