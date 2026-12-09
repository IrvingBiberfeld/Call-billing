import { nowIso, getClient } from './db.js';
import { rateFor, priceMinutes } from './pricing.js';
import { lastFinishedWeek } from './time.js';
import { config } from './config.js';
import { trySendEmail } from './mailer.js';
import { receiptEmail, paymentProblemEmail, adminSummaryEmail, welcomeEmail } from './emails.js';

const CALL_LABEL = { inbound: 'Phone session (client called)', outbound: 'Phone session (coach called)' };
const SESSION_LABEL = { in_person: 'In-person session', zoom: 'Zoom session' };

// Everything billable for a client that hasn't been charged yet and happened before `before`.
export function unbilledItems(db, coach, clientId, before) {
  const calls = db.prepare(`SELECT * FROM calls WHERE coach_id=? AND client_id=? AND charge_id IS NULL AND waived=0
    AND status='completed' AND billable_minutes > 0 AND started_at < ? ORDER BY started_at`).all(coach.id, clientId, before);
  const sessions = db.prepare(`SELECT * FROM sessions WHERE coach_id=? AND client_id=? AND charge_id IS NULL AND waived=0
    AND minutes > 0 AND occurred_at < ? ORDER BY occurred_at`).all(coach.id, clientId, before);
  const items = [
    ...calls.map((c) => ({ source: 'call', source_id: c.id, occurred_at: c.started_at, minutes: c.billable_minutes,
      description: CALL_LABEL[c.direction], amount_cents: priceMinutes(rateFor(db, coach, 'phone', c.started_at), c.billable_minutes) })),
    ...sessions.map((s) => ({ source: 'session', source_id: s.id, occurred_at: s.occurred_at, minutes: s.minutes,
      description: SESSION_LABEL[s.kind], amount_cents: priceMinutes(rateFor(db, coach, s.kind, s.occurred_at), s.minutes) })),
  ];
  return items.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}

// Creates the charge row and ties each call/session to it, all at once.
export function createCharge(db, coach, clientId, period) {
  return db.transaction(() => {
    const items = unbilledItems(db, coach, clientId, period.end);
    const total = items.reduce((s, i) => s + i.amount_cents, 0);
    if (!items.length || total <= 0) return null;
    const chargeId = db.prepare(`INSERT INTO charges (coach_id, client_id, period_start, period_end, amount_cents, status) VALUES (?,?,?,?,?,'pending')`)
      .run(coach.id, clientId, period.start, period.end, total).lastInsertRowid;
    const ins = db.prepare('INSERT INTO charge_items (charge_id, source, source_id, occurred_at, description, minutes, amount_cents) VALUES (?,?,?,?,?,?,?)');
    for (const i of items) {
      ins.run(chargeId, i.source, i.source_id, i.occurred_at, i.description, i.minutes, i.amount_cents);
      db.prepare(`UPDATE ${i.source === 'call' ? 'calls' : 'sessions'} SET charge_id=? WHERE id=?`).run(chargeId, i.source_id);
    }
    return chargeId;
  })();
}

export function chargeItems(db, chargeId) {
  return db.prepare('SELECT * FROM charge_items WHERE charge_id=? ORDER BY occurred_at').all(chargeId);
}

function setCharge(db, id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE charges SET ${keys.map((k) => `${k}=?`).join(', ')}, updated_at=? WHERE id=?`)
    .run(...keys.map((k) => fields[k]), nowIso(), id);
}

// Tries to collect one charge from the client's saved card. Emails the client either way.
export async function attemptCharge(ctx, chargeId) {
  const { db, coach, stripe } = ctx;
  const charge = db.prepare('SELECT * FROM charges WHERE id=?').get(chargeId);
  if (!charge || ['paid', 'paid_outside', 'void', 'processing'].includes(charge.status)) return charge;
  const client = getClient(db, charge.client_id);
  const items = chargeItems(db, chargeId);
  const attempts = charge.attempts + 1;

  if (!stripe || !client.stripe_customer_id || !client.stripe_payment_method_id) {
    setCharge(db, chargeId, { status: 'no_card', attempts, failure_message: 'No card on file' });
    await trySendEmail(paymentProblemEmail(coach, client, charge, items, 'no_card'));
    return db.prepare('SELECT * FROM charges WHERE id=?').get(chargeId);
  }

  try {
    const pi = await stripe.paymentIntents.create({
      amount: charge.amount_cents,
      currency: 'usd',
      customer: client.stripe_customer_id,
      payment_method: client.stripe_payment_method_id,
      off_session: true,
      confirm: true,
      description: `Sessions with ${coach.name}`,
      metadata: { charge_id: String(chargeId), client_id: String(client.id), coach_id: String(coach.id) },
    }, { idempotencyKey: `charge-${chargeId}-attempt-${attempts}` });

    if (pi.status === 'succeeded') {
      setCharge(db, chargeId, { status: 'paid', attempts, stripe_payment_intent_id: pi.id, paid_at: nowIso(), failure_message: null });
      await trySendEmail(receiptEmail(coach, client, charge, items));
    } else if (pi.status === 'processing') {
      setCharge(db, chargeId, { status: 'processing', attempts, stripe_payment_intent_id: pi.id });
    } else {
      setCharge(db, chargeId, { status: 'failed', attempts, stripe_payment_intent_id: pi.id, failure_message: `Card needs extra verification (${pi.status})` });
      await trySendEmail(paymentProblemEmail(coach, client, charge, items, 'failed'));
    }
  } catch (err) {
    const pi = err.payment_intent || err.raw?.payment_intent;
    setCharge(db, chargeId, { status: 'failed', attempts, stripe_payment_intent_id: pi?.id || null, failure_message: err.message });
    await trySendEmail(paymentProblemEmail(coach, client, charge, items, 'failed'));
  }
  return db.prepare('SELECT * FROM charges WHERE id=?').get(chargeId);
}

// Weekly run. Safe to call any number of times: each week is billed once.
export async function runBilling(ctx, { now = new Date(), force = false } = {}) {
  const { db, coach } = ctx;
  const period = lastFinishedWeek(coach.timezone, now, config.billing.hour);
  if (!force && now.toISOString() < period.dueAt) return { skipped: 'not due yet', period };
  const claimed = db.prepare('INSERT OR IGNORE INTO billing_runs (coach_id, period_start, period_end) VALUES (?,?,?)')
    .run(coach.id, period.start, period.end).changes;
  if (!claimed) return { skipped: 'already ran', period };

  const clientIds = db.prepare(`
    SELECT client_id FROM calls WHERE coach_id=? AND client_id IS NOT NULL AND charge_id IS NULL AND waived=0 AND status='completed' AND billable_minutes>0 AND started_at < ?
    UNION SELECT client_id FROM sessions WHERE coach_id=? AND charge_id IS NULL AND waived=0 AND minutes>0 AND occurred_at < ?`)
    .all(coach.id, period.end, coach.id, period.end).map((r) => r.client_id);

  const results = [];
  for (const clientId of clientIds) {
    const chargeId = createCharge(db, coach, clientId, period);
    if (!chargeId) continue;
    const charge = await attemptCharge(ctx, chargeId);
    results.push({ client: getClient(db, clientId).name, amount: charge.amount_cents, status: charge.status, message: charge.failure_message });
  }
  db.prepare('UPDATE billing_runs SET summary=? WHERE coach_id=? AND period_start=?').run(JSON.stringify(results), coach.id, period.start);
  if (config.email.adminEmail) await trySendEmail(adminSummaryEmail(coach, period, results));
  return { period, results };
}

export async function retryUnpaid(ctx, clientId) {
  const ids = ctx.db.prepare(`SELECT id FROM charges WHERE client_id=? AND status IN ('failed','no_card') ORDER BY id`).all(clientId);
  const out = [];
  for (const { id } of ids) out.push(await attemptCharge(ctx, id));
  return out;
}

// ---------- Stripe card saving (Checkout in "setup" mode = a SetupIntent on a Stripe-hosted page) ----------

export async function ensureCustomer(ctx, client) {
  if (client.stripe_customer_id) return client.stripe_customer_id;
  const customer = await ctx.stripe.customers.create({
    name: client.name, email: client.email || undefined, phone: client.phone || undefined,
    metadata: { client_id: String(client.id), coach_id: String(client.coach_id) },
  });
  ctx.db.prepare('UPDATE clients SET stripe_customer_id=? WHERE id=?').run(customer.id, client.id);
  return customer.id;
}

export async function startCardSetup(ctx, client, returnPath) {
  const customer = await ensureCustomer(ctx, client);
  const session = await ctx.stripe.checkout.sessions.create({
    mode: 'setup',
    customer,
    payment_method_types: ['card'],
    success_url: `${config.publicUrl}${returnPath}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.publicUrl}${returnPath}?cancelled=1`,
    metadata: { client_id: String(client.id), coach_id: String(client.coach_id) },
  });
  return session.url;
}

// Called when the client returns from Stripe and from the webhook; whichever comes first wins.
export async function finishCardSetup(ctx, sessionId) {
  const { db, stripe } = ctx;
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['setup_intent.payment_method'] });
  if (session.mode !== 'setup' || session.status !== 'complete') return { client: null };
  const client = db.prepare('SELECT * FROM clients WHERE stripe_customer_id=?').get(session.customer);
  const pm = session.setup_intent?.payment_method;
  if (!client || !pm) return { client };
  if (client.stripe_payment_method_id === pm.id) return { client, changed: false };

  await stripe.customers.update(session.customer, { invoice_settings: { default_payment_method: pm.id } });
  db.prepare('UPDATE clients SET stripe_payment_method_id=?, card_brand=?, card_last4=? WHERE id=?')
    .run(pm.id, pm.card?.brand || null, pm.card?.last4 || null, client.id);
  const updated = getClient(db, client.id);
  const firstCard = !client.stripe_payment_method_id;
  if (firstCard) await trySendEmail(welcomeEmail(ctx.coach, updated));
  const retried = await retryUnpaid(ctx, client.id);
  return { client: getClient(db, client.id), changed: true, retried };
}

// Stripe webhook events (for payments that finish later than the request).
export async function handleStripeEvent(ctx, event) {
  const { db } = ctx;
  const obj = event.data.object;
  if (event.type === 'checkout.session.completed' && obj.mode === 'setup') {
    await finishCardSetup(ctx, obj.id);
  } else if (event.type === 'payment_intent.succeeded' && obj.metadata?.charge_id) {
    const charge = db.prepare('SELECT * FROM charges WHERE id=?').get(Number(obj.metadata.charge_id));
    if (charge && charge.status !== 'paid') {
      setCharge(db, charge.id, { status: 'paid', paid_at: nowIso(), stripe_payment_intent_id: obj.id, failure_message: null });
      await trySendEmail(receiptEmail(ctx.coach, getClient(db, charge.client_id), charge, chargeItems(db, charge.id)));
    }
  } else if (event.type === 'payment_intent.payment_failed' && obj.metadata?.charge_id) {
    const charge = db.prepare('SELECT * FROM charges WHERE id=?').get(Number(obj.metadata.charge_id));
    if (charge && charge.status === 'processing') {
      setCharge(db, charge.id, { status: 'failed', failure_message: obj.last_payment_error?.message || 'Payment failed' });
      await trySendEmail(paymentProblemEmail(ctx.coach, getClient(db, charge.client_id), charge, chargeItems(db, charge.id), 'failed'));
    }
  }
}
