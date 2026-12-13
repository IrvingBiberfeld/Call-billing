import express from 'express';
import crypto from 'node:crypto';
import { html, raw, page, adminPage, initials, icon } from './html.js';
import { config, configStatus } from './config.js';
import { upsertClient, getClient } from './db.js';
import { normalizePhone, formatPhone } from './phone.js';
import { money, describeRate, roundMinutes, rateFor, priceMinutes } from './pricing.js';
import { fmtDateTime, fmtDate, fmtDuration, localToUtc, lastFinishedWeek } from './time.js';
import { unbilledItems, attemptCharge, runBilling, chargeItems } from './billing.js';
import { startClickToCall } from './voice.js';
import { sentLog } from './mailer.js';
import { lastText, resendSignupLink, sendPortalLink } from './sms.js';
import { listSlots, createBooking, cancelBooking, setSlot, upcomingBookings, getSettings, saveSettings, parseRanges, getBooking, KIND_LABEL, DAY_NAMES } from './booking.js';
import * as google from './google.js';
import { fmtSlot, fmtTime, dayKey, fmtDay, zoneName } from './time.js';
import { DateTime } from 'luxon';

// ---------- login (one shared admin password, signed cookie) ----------
const COOKIE = 'cb_admin';
const sign = (v) => crypto.createHmac('sha256', config.sessionSecret).update(v).digest('base64url');

function readCookie(req) {
  const m = (req.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : null;
}

function isLoggedIn(req) {
  if (!config.adminPassword || !config.sessionSecret) return false;
  const v = readCookie(req);
  if (!v) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}

function samePassword(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

const STATUS = { paid: 'Paid', paid_outside: 'Paid another way', failed: 'Declined', no_card: 'No card', pending: 'Pending', processing: 'Processing', void: 'Forgiven' };
const CALL_STATUS = { completed: 'Talked', missed: 'Missed', voicemail: 'Voicemail', ringing: 'Ringing', 'in-progress': 'On the call', failed: 'Did not connect' };
const pill = (s, text) => html`<span class="pill ${s}">${text || STATUS[s] || s}</span>`;
const back = (req, fallback) => req.get('referer') || fallback;
const withMsg = (url, msg) => `${url.split('?')[0]}?msg=${encodeURIComponent(msg)}`;

export function adminRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();
  r.use(express.urlencoded({ extended: false }));

  const C = () => ctx.coach;
  const tz = () => ctx.coach.timezone;
  const clientsList = () => db.prepare('SELECT * FROM clients WHERE coach_id=? AND active=1 ORDER BY name').all(C().id);
  const render = (req, title, body) => adminPage({ title, body, active: req.path.split('/')[1] || '', coachName: C().name, flash: req.query.msg });
  const who = (k) => html`<span class="who"><span class="avatar">${initials(k.name)}</span><a href="/admin/clients/${k.id}">${k.name}</a></span>`;
  const top = (title, sub, extra = '') => html`<div class="top"><div><h1>${title}</h1>${sub ? html`<p class="muted">${sub}</p>` : ''}</div>${extra}</div>`;
  const empty = (t) => html`<div class="empty">${t}</div>`;
  const signupUrl = () => `${config.publicUrl}/join/${C().slug}`;

  r.get('/login', (req, res) => {
    const setup = !config.adminPassword || !config.sessionSecret;
    res.send(page({
      title: 'Log in',
      error: req.query.bad ? 'Wrong password.' : setup ? 'Set ADMIN_PASSWORD and SESSION_SECRET first (see the setup guide).' : null,
      body: html`<form method="post" class="card"><label for="pw">Password</label>
<input id="pw" type="password" name="password" autocomplete="current-password" autofocus><p style="margin:16px 0 0"><button class="block">Log in</button></p></form>`,
    }));
  });

  r.post('/login', async (req, res) => {
    if (config.adminPassword && config.sessionSecret && samePassword(req.body.password || '', config.adminPassword)) {
      const exp = String(Date.now() + 30 * 24 * 3600 * 1000);
      const secure = config.publicUrl.startsWith('https') ? '; Secure' : '';
      res.set('Set-Cookie', `${COOKIE}=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 24 * 3600}${secure}`);
      return res.redirect(303, '/admin');
    }
    await new Promise((ok) => setTimeout(ok, 1000)); // slow down guessing
    res.redirect(303, '/admin/login?bad=1');
  });

  r.post('/logout', (req, res) => {
    res.set('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
    res.redirect(303, '/admin/login');
  });

  r.use((req, res, next) => (isLoggedIn(req) ? next() : res.redirect('/admin/login')));

  // ---------- helpers for tables ----------
  const callRows = (calls, { showClient = true } = {}) => {
    const clients = clientsList();
    return html`<div class="tablewrap"><table class="stack"><tr><th>When</th>${showClient ? html`<th>Client</th>` : ''}<th>Who called</th><th>Status</th><th class="num">Length</th><th class="num">Billed min</th><th>Billing</th><th></th></tr>
${calls.map((c) => {
    const client = c.client_id ? getClient(db, c.client_id) : null;
    const editable = !c.charge_id;
    return html`<tr>
<td class="nowrap">${fmtDateTime(c.started_at, tz())}</td>
${showClient ? html`<td>${client ? who(client) : html`<div>${pill('unknown', 'Unknown')} <span class="nowrap">${formatPhone(c.client_phone)}</span></div>
${textLine(c.client_phone, `/admin/calls/${c.id}/text`)}
${editable ? html`<form class="inline" method="post" action="/admin/calls/${c.id}/assign" style="display:flex;gap:6px;margin-top:6px"><select name="client_id" aria-label="Assign to client">
<option value="">Assign to…</option>${clients.map((k) => html`<option value="${k.id}">${k.name}</option>`)}</select><button class="small">Save</button></form>` : ''}`}</td>` : ''}
<td>${c.direction === 'inbound' ? 'Client' : 'Coach'}</td>
<td>${pill(c.status === 'failed' ? 'missed' : c.status, CALL_STATUS[c.status])}${c.voicemail_url ? html` <a href="${c.voicemail_url}.mp3" target="_blank" class="small">Listen</a>` : ''}</td>
<td class="num">${fmtDuration(c.duration_seconds)}</td>
<td class="num">${editable ? html`<form class="minutes" method="post" action="/admin/calls/${c.id}/minutes"><input name="minutes" inputmode="numeric" aria-label="Billed minutes" value="${c.billable_minutes}"><button class="small ghost">Set</button></form>` : c.billable_minutes}</td>
<td class="small">${c.charge_id ? html`<a href="/admin/charges#c${c.charge_id}">Charge #${c.charge_id}</a>` : c.waived ? 'Free (waived)' : c.status === 'completed' ? html`<span class="nowrap">${client ? 'Next Monday' : 'After signup'}</span>` : html`<span class="muted">–</span>`}</td>
<td>${editable && c.status === 'completed' ? html`<form class="inline" method="post" action="/admin/calls/${c.id}/waive"><button class="small ghost">${c.waived ? 'Un-waive' : 'Waive'}</button></form>` : ''}</td></tr>`;
  })}</table></div>`;
  };

  // "Link texted Dec 8 · Resend" under a caller who hasn't signed up.
  const textLine = (phone, action) => {
    const t = phone ? lastText(db, C().id, phone) : null;
    return html`<div class="small" style="display:flex;gap:8px;align-items:center;margin-top:4px;flex-wrap:wrap">
<span class="muted">${t ? (t.status === 'sent' ? `Signup link texted ${fmtDate(t.created_at, tz())}` : `Text failed ${fmtDate(t.created_at, tz())}`) : 'No signup link texted yet'}</span>
${config.sms.enabled ? html`<form class="inline" method="post" action="${action}"><button class="small ghost">${t ? 'Resend link' : 'Text signup link'}</button></form>` : ''}</div>`;
  };

  const chargeRows = (charges) => html`<div class="tablewrap"><table class="stack"><tr><th>#</th><th>Client</th><th>Week of</th><th class="num">Amount</th><th>Status</th><th></th></tr>
${charges.map((c) => html`<tr id="c${c.id}" class="has-sub"><td class="muted">${c.id}</td><td>${who(getClient(db, c.client_id))}</td>
<td class="nowrap">${fmtDate(c.period_start, tz())}</td><td class="num"><b>${money(c.amount_cents)}</b></td><td>${pill(c.status)}${c.failure_message && c.status !== 'paid' ? html`<div class="muted small">${c.failure_message}</div>` : ''}</td>
<td><div class="actions">${['failed', 'no_card', 'pending'].includes(c.status) ? html`
<form class="inline" method="post" action="/admin/charges/${c.id}/retry"><button class="small">Retry card</button></form>
<form class="inline" method="post" action="/admin/charges/${c.id}/paid-outside"><button class="small ghost">Paid another way</button></form>
<form class="inline" method="post" action="/admin/charges/${c.id}/void"><button class="small danger">Forgive</button></form>` : ''}</div></td></tr>
<tr class="sub"><td></td><td colspan="5">${chargeItems(db, c.id).map((i) => `${fmtDateTime(i.occurred_at, tz())} · ${i.description} · ${i.minutes} min · ${money(i.amount_cents)}`).join('   |   ')}</td></tr>`)}</table></div>`;

  // ---------- overview ----------
  r.get('/', (req, res) => {
    const coach = C();
    const unpaid = db.prepare(`SELECT * FROM charges WHERE coach_id=? AND status IN ('failed','no_card','pending') ORDER BY created_at DESC`).all(coach.id);
    const unknown = db.prepare(`SELECT * FROM calls WHERE coach_id=? AND client_id IS NULL AND charge_id IS NULL AND status IN ('completed','in-progress') ORDER BY started_at DESC LIMIT 200`).all(coach.id);
    const recent = db.prepare(`SELECT * FROM calls WHERE coach_id=? ORDER BY started_at DESC LIMIT 15`).all(coach.id);
    const farFuture = '9999-01-01T00:00:00.000Z';
    const pending = clientsList().map((k) => ({ k, items: unbilledItems(db, coach, k.id, farFuture) })).filter((p) => p.items.length);
    const lastRun = db.prepare('SELECT * FROM billing_runs WHERE coach_id=? ORDER BY period_start DESC LIMIT 1').get(coach.id);
    const week = lastFinishedWeek(coach.timezone, new Date(), config.billing.hour);
    const st = configStatus();
    const LABELS = { admin: 'dashboard password', twilio: 'Twilio number', coachPhone: "her phone number", stripe: 'Stripe', stripeWebhook: 'Stripe webhook', email: 'email sending', publicUrl: 'web address', sms: 'texting (waiting for Twilio approval)', google: 'Google Calendar' };
    const missing = Object.entries(st).filter(([, v]) => !v).map(([k]) => LABELS[k]);
    const weekDone = db.prepare('SELECT 1 FROM billing_runs WHERE coach_id=? AND period_start=?').get(coach.id, week.start);

    const unpaidTotal = unpaid.reduce((s, c) => s + c.amount_cents, 0);
    const unknownValue = unknown.filter((c) => !c.waived).reduce((s, c) => s + priceMinutes(rateFor(db, coach, 'phone', c.started_at), c.billable_minutes), 0);
    const pendingTotal = pending.reduce((s, p) => s + p.items.reduce((t, i) => t + i.amount_cents, 0), 0);
    res.send(render(req, 'Overview', html`
${top('Overview', `Billing runs every Monday at ${config.billing.hour}:00. ${lastRun ? `Last run ${fmtDate(lastRun.ran_at, coach.timezone)}.` : 'No billing runs yet.'}`)}
${missing.length ? html`<div class="flash err">Setup not finished: ${missing.join(', ')}. <a href="/admin/setup">Open Setup</a></div>` : ''}
<div class="tiles">
<div class="tile ${unpaidTotal ? 'alert' : ''}"><span class="lbl">Unpaid</span><span class="big">${money(unpaidTotal)}</span><span class="sub">${unpaid.length} charge${unpaid.length === 1 ? '' : 's'} need attention</span></div>
<div class="tile"><span class="lbl">To bill next Monday</span><span class="big">${money(pendingTotal)}</span><span class="sub">${pending.length} client${pending.length === 1 ? '' : 's'}</span></div>
<div class="tile ${unknown.length ? 'alert' : ''}"><span class="lbl">Not signed up yet</span><span class="big">${money(unknownValue)}</span><span class="sub">${unknown.length} call${unknown.length === 1 ? '' : 's'}, billed once they sign up</span></div>
</div>
<div class="linkbox">${raw('<svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>')}<span>Signup link for clients</span><code>${signupUrl()}</code></div>

<h2>Coming up</h2>${bookingRows(upcomingBookings(db, coach.id).slice(0, 5))}${upcomingBookings(db, coach.id).length > 5 ? html`<p><a href="/admin/schedule">See all bookings →</a></p>` : ''}
<h2>Unpaid</h2>${unpaid.length ? chargeRows(unpaid) : empty('Nothing unpaid. Everyone is up to date.')}
${unknown.length ? html`<h2>Callers who haven't signed up</h2><p class="muted small" style="margin:-4px 0 12px">These calls stay here until the caller signs up with the same phone number (then they're billed the next Monday), or you assign them to a client, or waive them.</p>${callRows(unknown)}` : ''}
<h2>Waiting to be billed</h2>
${pending.length ? html`<div class="tablewrap"><table class="stack"><tr><th>Client</th><th class="num">Sessions</th><th class="num">Minutes</th><th class="num">Amount</th><th>Card</th></tr>
${pending.map(({ k, items }) => html`<tr><td>${who(k)}</td><td class="num">${items.length}</td>
<td class="num">${items.reduce((s, i) => s + i.minutes, 0)}</td><td class="num"><b>${money(items.reduce((s, i) => s + i.amount_cents, 0))}</b></td>
<td>${k.card_last4 ? html`<span class="nowrap">•••• ${k.card_last4}</span>` : pill('no_card', 'No card')}</td></tr>`)}</table></div>` : empty('Nothing waiting yet.')}
${weekDone ? html`<p class="muted small">Last week (${week.label}) has been billed. These will be charged next Monday.</p>` : html`<form method="post" action="/admin/billing/run" style="margin-top:12px" onsubmit="return confirm('Charge everyone now for the week of ${week.label}? Each week is only billed once.')">
<button class="ghost">Run billing now for ${week.label}</button></form>`}
<h2>Recent calls</h2>${callRows(recent)}<p><a href="/admin/calls">See all calls →</a></p>`));
  });

  r.post('/billing/run', async (req, res) => {
    const out = await runBilling(ctx, { force: true });
    res.redirect(303, withMsg('/admin', out.skipped ? `That week was already billed.` : `Billing done: ${out.results.length} charge(s).`));
  });

  // ---------- calls ----------
  r.get('/calls', (req, res) => {
    const calls = db.prepare('SELECT * FROM calls WHERE coach_id=? ORDER BY started_at DESC LIMIT 300').all(C().id);
    res.send(render(req, 'Calls', html`${top('Calls', "Billed minutes are rounded to the nearest minute. You can change it, waive a call, or assign an unknown caller until the call has been charged.")}${callRows(calls)}`));
  });

  const unbilledCall = (id) => db.prepare('SELECT * FROM calls WHERE id=? AND coach_id=? AND charge_id IS NULL').get(id, C().id);

  r.post('/calls/:id/assign', (req, res) => {
    const call = unbilledCall(Number(req.params.id));
    const client = getClient(db, Number(req.body.client_id));
    if (call && client) db.prepare('UPDATE calls SET client_id=? WHERE id=?').run(client.id, call.id);
    res.redirect(303, back(req, '/admin/calls'));
  });

  r.post('/calls/:id/text', async (req, res) => {
    const call = db.prepare('SELECT * FROM calls WHERE id=? AND coach_id=?').get(Number(req.params.id), C().id);
    try {
      if (!call?.client_phone) throw new Error('No phone number for this call.');
      await resendSignupLink(ctx, call.client_phone);
      res.redirect(303, withMsg(back(req, '/admin'), `Signup link texted to ${formatPhone(call.client_phone)}.`));
    } catch (err) {
      res.redirect(303, withMsg(back(req, '/admin'), `Could not send text: ${err.message}`));
    }
  });

  r.post('/calls/:id/waive', (req, res) => {
    const call = unbilledCall(Number(req.params.id));
    if (call) db.prepare('UPDATE calls SET waived=? WHERE id=?').run(call.waived ? 0 : 1, call.id);
    res.redirect(303, back(req, '/admin/calls'));
  });

  r.post('/calls/:id/minutes', (req, res) => {
    const call = unbilledCall(Number(req.params.id));
    const m = Number.parseInt(req.body.minutes, 10);
    if (call && m >= 0 && m < 600) db.prepare(`UPDATE calls SET billable_minutes=?, status=CASE WHEN ?>0 THEN 'completed' ELSE status END WHERE id=?`).run(m, m, call.id);
    res.redirect(303, back(req, '/admin/calls'));
  });

  // ---------- clients ----------
  r.get('/clients', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const rows = db.prepare('SELECT * FROM clients WHERE coach_id=? ORDER BY active DESC, name').all(C().id)
      .filter((k) => !q || k.name.toLowerCase().includes(q) || (k.email || '').toLowerCase().includes(q) || (digits.length >= 3 && (k.phone || '').includes(digits)));
    if (q && rows.length === 1) return res.redirect(`/admin/clients/${rows[0].id}`);
    res.send(render(req, 'Clients', html`${top('Clients', q ? `${rows.length} match${rows.length === 1 ? '' : 'es'} for "${req.query.q}"` : '')}
<div class="linkbox"><span>Clients usually sign themselves up here:</span><code>${signupUrl()}</code></div>
<p class="muted small" style="margin:0 0 16px">You can also add someone below and send them their personal link to add a card.</p>
<div class="tablewrap"><table class="stack"><tr><th>Code</th><th>Name</th><th>Phone</th><th>Email</th><th>Card</th></tr>
${rows.map((k) => html`<tr><td class="muted">${k.code}</td><td>${who(k)}${k.active ? '' : html` <span class="muted small">(archived)</span>`}</td><td class="nowrap">${formatPhone(k.phone)}</td><td>${k.email || ''}</td>
<td>${k.card_last4 ? html`<span class="nowrap">•••• ${k.card_last4}</span>` : pill('no_card', 'No card')}</td></tr>`)}</table></div>
<h2>Add a client</h2><form method="post" action="/admin/clients" class="card"><div class="row">
<div><label for="n-name">Name</label><input id="n-name" name="name" required></div><div><label for="n-phone">Phone</label><input id="n-phone" name="phone" type="tel" required></div>
<div><label for="n-email">Email</label><input id="n-email" name="email" type="email"></div></div><p style="margin:16px 0 0"><button>Add client</button></p></form>`));
  });

  r.post('/clients', (req, res) => {
    const phone = normalizePhone(req.body.phone);
    if (!req.body.name || !phone) return res.redirect(303, withMsg('/admin/clients', 'Name and a valid phone are required.'));
    const k = upsertClient(db, C().id, { name: req.body.name.trim(), email: (req.body.email || '').trim() || null, phone });
    res.redirect(303, `/admin/clients/${k.id}`);
  });

  r.get('/clients/:id', (req, res) => {
    const k = getClient(db, Number(req.params.id));
    if (!k || k.coach_id !== C().id) return res.status(404).send('Not found');
    const calls = db.prepare('SELECT * FROM calls WHERE client_id=? ORDER BY started_at DESC LIMIT 100').all(k.id);
    const sessions = db.prepare('SELECT * FROM sessions WHERE client_id=? ORDER BY occurred_at DESC LIMIT 100').all(k.id);
    const charges = db.prepare('SELECT * FROM charges WHERE client_id=? ORDER BY created_at DESC').all(k.id);
    const cap = (x) => (x || 'card').replace(/^./, (c) => c.toUpperCase());
    res.send(render(req, k.name, html`<div class="top"><div class="who" style="gap:14px"><span class="avatar" style="width:52px;height:52px;font-size:18px">${initials(k.name)}</span>
<div><h1>${k.name}</h1><p class="muted">Client code ${k.code}${k.active ? '' : ' · archived'}</p></div></div>
<div class="actions">${config.sms.enabled && k.phone ? html`<form class="inline" method="post" action="/admin/clients/${k.id}/text"><button class="ghost">${icon('mail')} Text their link</button></form>` : ''}
<form class="inline" method="post" action="/admin/clients/${k.id}/call"><button>${icon('phone')} Call now</button></form></div></div>
<div class="tiles">
<div class="tile"><span class="lbl">Phone</span><span class="big" style="font-size:20px">${formatPhone(k.phone) || '–'}</span><span class="sub">${k.email || 'No email'}</span></div>
<div class="tile ${k.card_last4 ? '' : 'alert'}"><span class="lbl">Card</span><span class="big" style="font-size:20px">${k.card_last4 ? `${cap(k.card_brand)} •••• ${k.card_last4}` : 'None yet'}</span><span class="sub">${k.card_last4 ? 'Charged each Monday' : 'Send them their personal link'}</span></div>
<div class="tile"><span class="lbl">Calling from her flip phone</span><span class="big" style="font-size:20px">${k.code} #</span><span class="sub">Call the business number, enter PIN, then this code</span></div></div>
<div class="card small"><b>Personal link</b> for receipts and updating their card:<br><code>${config.publicUrl}/portal/${k.portal_token}</code>
<p class="muted" style="margin:10px 0 0">"Call now" rings her phone first. She presses any key, then the client is called from the business number.</p></div>
<details class="card"><summary>Edit details</summary><form method="post" action="/admin/clients/${k.id}">
<div class="row"><div><label for="e-name">Name</label><input id="e-name" name="name" value="${k.name}"></div><div><label for="e-phone">Phone</label><input id="e-phone" name="phone" value="${formatPhone(k.phone)}"></div>
<div><label for="e-email">Email</label><input id="e-email" name="email" value="${k.email || ''}"></div></div><label for="e-notes">Notes</label><textarea id="e-notes" name="notes">${k.notes || ''}</textarea>
<label class="check" style="margin:14px 0"><input type="checkbox" name="active" ${k.active ? raw('checked') : ''}> <span>Active</span></label><button>Save</button></form></details>
<div class="top" style="margin:34px 0 12px;align-items:center"><h2 style="margin:0">Upcoming bookings</h2><a class="btn small ghost" href="/admin/schedule?client=${k.id}#b-client">Book for ${k.name.split(' ')[0]}</a></div>
${bookingRows(upcomingBookings(db, C().id, k.id), { showClient: false })}
<h2>Charges</h2>${charges.length ? chargeRows(charges) : empty('None yet.')}
<h2>Phone calls</h2>${calls.length ? callRows(calls, { showClient: false }) : empty('None yet.')}
<h2>In-person and Zoom sessions</h2>${sessionRows(sessions)}<p><a href="/admin/sessions?client=${k.id}">Add a session →</a></p>`));
  });

  r.post('/clients/:id', (req, res) => {
    const k = getClient(db, Number(req.params.id));
    if (!k || k.coach_id !== C().id) return res.status(404).send('Not found');
    const phone = normalizePhone(req.body.phone);
    try {
      db.prepare('UPDATE clients SET name=?, phone=?, email=?, notes=?, active=? WHERE id=?')
        .run(req.body.name || k.name, phone || k.phone, req.body.email || null, req.body.notes || null, req.body.active ? 1 : 0, k.id);
    } catch {
      return res.redirect(303, withMsg(`/admin/clients/${k.id}`, 'Another client already has that phone number.'));
    }
    if (phone) db.prepare('UPDATE calls SET client_id=? WHERE coach_id=? AND client_id IS NULL AND client_phone=? AND charge_id IS NULL').run(k.id, C().id, phone);
    res.redirect(303, withMsg(`/admin/clients/${k.id}`, 'Saved.'));
  });

  r.post('/clients/:id/text', async (req, res) => {
    const k = getClient(db, Number(req.params.id));
    try {
      if (!k?.phone) throw new Error('This client has no phone number.');
      await sendPortalLink(ctx, k);
      res.redirect(303, withMsg(`/admin/clients/${k.id}`, `Personal link texted to ${formatPhone(k.phone)}.`));
    } catch (err) {
      res.redirect(303, withMsg(`/admin/clients/${req.params.id}`, `Could not send text: ${err.message}`));
    }
  });

  r.post('/clients/:id/call', async (req, res) => {
    const k = getClient(db, Number(req.params.id));
    try {
      await startClickToCall(ctx, k);
      res.redirect(303, withMsg(`/admin/clients/${k.id}`, 'Calling her phone now. She presses any key to connect to the client.'));
    } catch (err) {
      res.redirect(303, withMsg(`/admin/clients/${k.id}`, `Could not start call: ${err.message}`));
    }
  });

  // ---------- manual sessions (in person / Zoom) ----------
  function sessionRows(sessions) {
    if (!sessions.length) return empty('None yet.');
    return html`<div class="tablewrap"><table class="stack"><tr><th>When</th><th>Client</th><th>Type</th><th class="num">Minutes</th><th>Note</th><th>Billing</th><th></th></tr>
${sessions.map((s) => html`<tr><td class="nowrap">${fmtDateTime(s.occurred_at, tz())}</td><td>${who(getClient(db, s.client_id))}</td><td><span class="tag ${s.kind}">${s.kind === 'zoom' ? 'Zoom' : 'In person'}</span></td>
<td class="num">${s.minutes}</td><td>${s.note || ''}</td><td class="small">${s.charge_id ? html`<a href="/admin/charges#c${s.charge_id}">Charge #${s.charge_id}</a>` : s.waived ? 'Free (waived)' : 'Next Monday'}</td>
<td>${s.charge_id ? '' : html`<form class="inline" method="post" action="/admin/sessions/${s.id}/delete" onsubmit="return confirm('Delete this session?')"><button class="small danger">Delete</button></form>`}</td></tr>`)}</table></div>`;
  }

  r.get('/sessions', (req, res) => {
    const sessions = db.prepare('SELECT * FROM sessions WHERE coach_id=? ORDER BY occurred_at DESC LIMIT 200').all(C().id);
    const pre = Number(req.query.client) || null;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: tz() });
    res.send(render(req, 'Sessions', html`${top('In-person and Zoom sessions', 'Phone calls are logged by themselves. Add in-person and Zoom sessions here and they are billed with the next Monday run.')}
<form method="post" action="/admin/sessions" class="card"><h3>Add a session</h3><div class="row">
<div><label>Client</label><select name="client_id" required><option value="">choose…</option>
${clientsList().map((k) => html`<option value="${k.id}" ${k.id === pre ? raw('selected') : ''}>${k.name}</option>`)}</select></div>
<div><label>Type</label><select name="kind"><option value="in_person">In person</option><option value="zoom">Zoom</option></select></div>
<div><label>Date</label><input type="date" name="date" value="${today}" required></div>
<div><label>Start time</label><input type="time" name="time" value="12:00"></div>
<div><label>Minutes</label><input name="minutes" type="number" min="1" value="45" required></div></div>
<label>Note (optional)</label><input name="note"><p style="margin:16px 0 0"><button>Add session</button></p></form>
<h2>Logged sessions</h2>${sessionRows(sessions)}`));
  });

  r.post('/sessions', (req, res) => {
    const k = getClient(db, Number(req.body.client_id));
    const minutes = Number.parseInt(req.body.minutes, 10);
    const when = localToUtc(req.body.date, req.body.time, tz());
    if (!k || !(minutes > 0) || !when || !['in_person', 'zoom'].includes(req.body.kind)) {
      return res.redirect(303, withMsg('/admin/sessions', 'Please fill in client, date and minutes.'));
    }
    db.prepare('INSERT INTO sessions (coach_id, client_id, kind, occurred_at, minutes, note) VALUES (?,?,?,?,?,?)')
      .run(C().id, k.id, req.body.kind, when, minutes, req.body.note || null);
    res.redirect(303, withMsg('/admin/sessions', `Added ${minutes} min for ${k.name}.`));
  });

  r.post('/sessions/:id/delete', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id=? AND coach_id=? AND charge_id IS NULL').run(Number(req.params.id), C().id);
    res.redirect(303, back(req, '/admin/sessions'));
  });

  // ---------- charges ----------
  r.get('/charges', (req, res) => {
    const charges = db.prepare('SELECT * FROM charges WHERE coach_id=? ORDER BY created_at DESC LIMIT 300').all(C().id);
    res.send(render(req, 'Charges', html`${top('Charges')}${charges.length ? chargeRows(charges) : html`<p class="muted">No charges yet. Billing runs every Monday at ${config.billing.hour}:00.</p>`}`));
  });

  const openCharge = (id) => db.prepare(`SELECT * FROM charges WHERE id=? AND coach_id=? AND status IN ('failed','no_card','pending')`).get(id, C().id);

  r.post('/charges/:id/retry', async (req, res) => {
    const c = openCharge(Number(req.params.id));
    const out = c ? await attemptCharge(ctx, c.id) : null;
    res.redirect(303, withMsg(back(req, '/admin/charges'), out ? `Charge #${out.id}: ${STATUS[out.status]}` : 'Nothing to retry.'));
  });

  r.post('/charges/:id/paid-outside', (req, res) => {
    const c = openCharge(Number(req.params.id));
    if (c) db.prepare(`UPDATE charges SET status='paid_outside', paid_at=?, updated_at=? WHERE id=?`).run(new Date().toISOString(), new Date().toISOString(), c.id);
    res.redirect(303, back(req, '/admin/charges'));
  });

  r.post('/charges/:id/void', (req, res) => {
    const c = openCharge(Number(req.params.id));
    if (c) db.prepare(`UPDATE charges SET status='void', updated_at=? WHERE id=?`).run(new Date().toISOString(), c.id);
    res.redirect(303, back(req, '/admin/charges'));
  });

  // ---------- rates ----------
  r.get('/rates', (req, res) => {
    const rates = db.prepare('SELECT * FROM rates WHERE coach_id=? ORDER BY kind DESC, effective_from').all(C().id);
    res.send(render(req, 'Rates', html`${top('Rates', "Each session is priced by the minute using the rate in effect on the day it happened. To change prices, add a new rate with the date it starts.")}
<div class="tablewrap"><table class="stack"><tr><th>Type</th><th>Price</th><th class="num">Per minute</th><th>Starts</th></tr>
${rates.map((x) => html`<tr><td>${x.kind === 'phone' ? 'Phone' : 'In person / Zoom'}</td><td><b>${describeRate(x)}</b></td><td class="num">${money(x.cents_per_block / x.block_minutes)}</td>
<td>${x.effective_from <= '2000-01-01' ? 'From the start' : fmtDate(x.effective_from + 'T12:00:00Z', 'UTC')}</td></tr>`)}</table></div>
<h2>Change a price</h2><form method="post" action="/admin/rates" class="card"><div class="row">
<div><label>Type</label><select name="kind"><option value="phone">Phone</option><option value="in_person">In person / Zoom</option></select></div>
<div><label>Price ($)</label><input name="dollars" type="number" step="0.01" min="0" required></div>
<div><label>Per how many minutes</label><input name="block" type="number" min="1" value="45" required></div>
<div><label>Starts on</label><input name="from" type="date" required></div></div><p style="margin:16px 0 0"><button>Add rate</button></p></form>`));
  });

  r.post('/rates', (req, res) => {
    const cents = Math.round(Number(req.body.dollars) * 100);
    const block = Number.parseInt(req.body.block, 10);
    if (!['phone', 'in_person'].includes(req.body.kind) || !(cents >= 0) || !(block > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(req.body.from || '')) {
      return res.redirect(303, withMsg('/admin/rates', 'Please fill in all fields.'));
    }
    db.prepare(`INSERT INTO rates (coach_id, kind, cents_per_block, block_minutes, effective_from) VALUES (?,?,?,?,?)
      ON CONFLICT (coach_id, kind, effective_from) DO UPDATE SET cents_per_block=excluded.cents_per_block, block_minutes=excluded.block_minutes`)
      .run(C().id, req.body.kind, cents, block, req.body.from);
    res.redirect(303, withMsg('/admin/rates', 'Rate saved.'));
  });

  // ---------- schedule & bookings ----------
  const bookingRows = (list, { showClient = true } = {}) => list.length ? html`<div class="tablewrap"><table class="stack"><tr><th>When</th>${showClient ? html`<th>Client</th>` : ''}<th>Type</th><th>Calendar</th><th></th></tr>
${list.map((b) => {
    const k = getClient(db, b.client_id);
    const past = b.starts_at < new Date().toISOString();
    return html`<tr><td class="nowrap"><b>${fmtSlot(b.starts_at, tz())}</b>${b.booked_by === 'coach' ? html`<div class="muted small">Booked by you</div>` : ''}</td>
${showClient ? html`<td>${who(k)}</td>` : ''}<td><span class="tag ${b.kind}">${KIND_LABEL[b.kind]}</span></td>
<td class="small">${b.google_event_id ? html`<span class="pill paid">On Google Calendar</span>` : b.google_error ? html`<span class="pill failed" title="${b.google_error}">Not added</span>` : html`<span class="muted">–</span>`}</td>
<td><div class="actions">${past && b.kind !== 'phone' && !b.session_id ? html`<form class="inline" method="post" action="/admin/bookings/${b.id}/bill"><button class="small">Bill this session</button></form>` : ''}
${b.session_id ? html`<span class="muted small">Billed as a session</span>` : ''}
${!past ? html`<form class="inline" method="post" action="/admin/bookings/${b.id}/cancel" onsubmit="return confirm('Cancel this booking? The client will get an email.')"><button class="small danger">Cancel</button></form>` : ''}</div></td></tr>`;
  })}</table></div>` : empty('No upcoming bookings.');

  r.get('/schedule', async (req, res) => {
    const coach = C();
    const s = getSettings(db, coach.id);
    const week = Math.max(0, Math.min(12, Number.parseInt(req.query.week, 10) || 0));
    const from = DateTime.now().setZone(coach.timezone).startOf('day').plus({ weeks: week });
    const slots = await listSlots(ctx, { from: from.toJSDate(), days: 14, admin: true });
    const byDay = new Map();
    for (let d = 0; d < 14; d++) byDay.set(from.plus({ days: d }).toISODate(), []);
    for (const sl of slots) byDay.get(dayKey(sl.start, coach.timezone))?.push(sl);
    const acc = google.account(ctx);
    const gReady = configStatus().google;
    const upcoming = upcomingBookings(db, coach.id);
    const pre = Number(req.query.client) || null;
    const chip = (sl) => {
      const t = fmtTime(sl.start, coach.timezone);
      if (sl.state === 'booked') { const k = getClient(db, sl.booking.client_id); return html`<a class="tchip booked" href="/admin/clients/${k.id}" title="${KIND_LABEL[sl.booking.kind]} with ${k.name}">${t} · ${initials(k.name)}</a>`; }
      if (sl.state === 'busy') return html`<span class="tchip busy" title="Busy on her Google Calendar">${t}</span>`;
      if (sl.past) return html`<span class="tchip past ${sl.state}">${t}</span>`;
      const next = sl.state === 'open' ? (sl.regular ? 'closed' : 'regular') : (sl.regular ? 'regular' : 'open');
      return html`<form class="inline" method="post" action="/admin/schedule/slot"><input type="hidden" name="starts_at" value="${sl.start}"><input type="hidden" name="state" value="${next}">
<button class="tchip ${sl.state} ${sl.regular ? '' : 'extra'}" title="${sl.state === 'open' ? 'Open: click to close' : 'Closed: click to open'}">${t}</button></form>`;
    };
    res.send(render(req, 'Schedule', html`${top('Schedule', `Clients book open ${s.slotMinutes}-minute times from their account page. Times in ${zoneName(coach.timezone)}.`,
      html`<div class="actions"><a class="btn ghost" href="/admin/schedule/hours">${icon('gear', 16)} Hours and rules</a></div>`)}
${!s.enabled ? html`<div class="flash err">Online booking is turned off. Turn it on under <a href="/admin/schedule/hours">Hours and rules</a>.</div>` : ''}
<div class="card cardline"><div class="cardchip"><div class="chip" style="cursor:default">${icon('calendar', 16)}</div><div>
${acc ? html`<b>Connected to Google Calendar</b><div class="muted small">${acc.email || ''} · bookings are added there, and busy times there are hidden from clients</div>`
    : html`<b>Google Calendar not connected</b><div class="muted small">${gReady ? 'Connect once so bookings appear on her calendar and her busy times are hidden.' : 'Add the Google settings first (see the setup guide), then connect here.'}</div>`}</div></div>
${acc ? html`<form method="post" action="/admin/google/disconnect"><button class="small ghost">Disconnect</button></form>` : gReady ? html`<a class="btn" href="/admin/google/connect">Connect Google Calendar</a>` : ''}</div>

<h2>Upcoming bookings</h2>${bookingRows(upcoming)}

<div class="top" style="margin:34px 0 12px;align-items:center"><h2 style="margin:0">Open and close times</h2>
<div class="actions">${week > 0 ? html`<a class="btn small ghost" href="/admin/schedule?week=${week - 2 < 0 ? 0 : week - 2}">← Earlier</a>` : ''}<a class="btn small ghost" href="/admin/schedule?week=${week + 2}">Later →</a></div></div>
<div class="legend"><span><span class="tchip">10:00 AM</span> open</span><span><span class="tchip closed">10:00 AM</span> closed by you</span><span><span class="tchip booked">10:00 AM · JC</span> booked</span><span><span class="tchip busy">10:00 AM</span> busy on Google</span><span><span class="tchip extra">10:00 AM</span> extra time you added</span></div>
<p class="muted small" style="margin:-4px 0 12px">Click a time to close it (for example when something comes up) or open it again.</p>
<div class="sched">${[...byDay.entries()].map(([day, list]) => {
      const anyOpen = list.some((x) => x.state === 'open' && !x.past);
      const anyClosed = list.some((x) => x.state === 'closed' && !x.past);
      return html`<div class="sday"><div class="dn"><b>${fmtDay(day)}</b>
${anyOpen ? html`<form method="post" action="/admin/schedule/day"><input type="hidden" name="date" value="${day}"><input type="hidden" name="action" value="close"><button class="small ghost">Close day</button></form>`
    : anyClosed ? html`<form method="post" action="/admin/schedule/day"><input type="hidden" name="date" value="${day}"><input type="hidden" name="action" value="reopen"><button class="small ghost">Reopen day</button></form>` : ''}</div>
<div class="chips">${list.length ? list.map(chip) : html`<span class="muted small">No hours this day</span>`}</div></div>`;
    })}</div>

<div class="row" style="gap:0 16px;margin-top:22px">
<form method="post" action="/admin/schedule/extra" class="card"><h3>Add an extra time</h3><p class="muted small" style="margin:6px 0 0">Opens a one-off time outside her usual hours.</p>
<div class="row"><div><label for="x-date">Date</label><input id="x-date" type="date" name="date" required></div><div><label for="x-time">Start</label><input id="x-time" type="time" name="time" required></div></div>
<p style="margin:16px 0 0"><button>Open this time</button></p></form>
<form method="post" action="/admin/bookings" class="card"><h3>Book for a client</h3><p class="muted small" style="margin:6px 0 0">For bookings made by phone. Any time works, even if it is closed.</p>
<label for="b-client">Client</label><select id="b-client" name="client_id" required><option value="">Choose…</option>${clientsList().map((k) => html`<option value="${k.id}" ${k.id === pre ? raw('selected') : ''}>${k.name}</option>`)}</select>
<div class="row"><div><label for="b-date">Date</label><input id="b-date" type="date" name="date" required></div><div><label for="b-time">Start</label><input id="b-time" type="time" name="time" required></div>
<div><label for="b-kind">Type</label><select id="b-kind" name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></div></div>
<p style="margin:16px 0 0"><button>Book</button></p></form></div>`));
  });

  r.post('/schedule/slot', (req, res) => {
    const st = String(req.body.starts_at || '');
    if (/^\d{4}-\d{2}-\d{2}T/.test(st) && ['open', 'closed', 'regular'].includes(req.body.state)) setSlot(ctx, st, req.body.state);
    res.redirect(303, back(req, '/admin/schedule'));
  });

  r.post('/schedule/day', async (req, res) => {
    const day = DateTime.fromISO(String(req.body.date || ''), { zone: tz() });
    if (day.isValid) {
      const slots = await listSlots(ctx, { from: day.toJSDate(), days: 1, admin: true });
      for (const sl of slots) {
        if (sl.past || sl.state === 'booked') continue;
        if (req.body.action === 'close' && sl.state === 'open') setSlot(ctx, sl.start, sl.regular ? 'closed' : 'regular');
        if (req.body.action === 'reopen' && sl.state === 'closed') setSlot(ctx, sl.start, 'regular');
      }
    }
    res.redirect(303, back(req, '/admin/schedule'));
  });

  r.post('/schedule/extra', (req, res) => {
    const when = localToUtc(req.body.date, req.body.time, tz());
    if (when) setSlot(ctx, when, 'open');
    res.redirect(303, withMsg('/admin/schedule', when ? `Opened ${fmtSlot(when, tz())}.` : 'Please pick a date and time.'));
  });

  r.post('/bookings', async (req, res) => {
    const when = localToUtc(req.body.date, req.body.time, tz());
    try {
      if (!when) throw new Error('Please pick a date and time.');
      const b = await createBooking(ctx, { clientId: Number(req.body.client_id), startsAt: when, kind: req.body.kind, byCoach: true });
      res.redirect(303, withMsg('/admin/schedule', `Booked ${getClient(db, b.client_id).name} for ${fmtSlot(b.starts_at, tz())}. They got a confirmation email.`));
    } catch (err) {
      res.redirect(303, withMsg('/admin/schedule', err.message));
    }
  });

  r.post('/bookings/:id/cancel', async (req, res) => {
    const b = getBooking(db, Number(req.params.id));
    if (b && b.coach_id === C().id) await cancelBooking(ctx, b.id, { byCoach: true });
    res.redirect(303, withMsg(back(req, '/admin/schedule'), 'Booking cancelled. The client got an email.'));
  });

  r.post('/bookings/:id/bill', (req, res) => {
    const b = getBooking(db, Number(req.params.id));
    if (b && b.coach_id === C().id && b.kind !== 'phone' && !b.session_id) {
      const minutes = Math.round((new Date(b.ends_at) - new Date(b.starts_at)) / 60000);
      const sid = db.prepare('INSERT INTO sessions (coach_id, client_id, kind, occurred_at, minutes, note) VALUES (?,?,?,?,?,?)')
        .run(C().id, b.client_id, b.kind, b.starts_at, minutes, 'From booking').lastInsertRowid;
      db.prepare('UPDATE bookings SET session_id=? WHERE id=?').run(sid, b.id);
    }
    res.redirect(303, withMsg(back(req, '/admin/schedule'), 'Added to next Monday\'s billing.'));
  });

  r.get('/schedule/hours', (req, res) => {
    const s = getSettings(db, C().id);
    res.send(render(req, 'Hours and rules', html`${top('Hours and rules', 'Her usual weekly hours. You can still open or close single times on the Schedule page.')}
<form method="post" action="/admin/schedule/hours"><div class="card"><h3>Weekly hours</h3>
<p class="muted small" style="margin:6px 0 0">Write each day's hours like <code>10:00-13:00, 14:00-18:00</code>. Leave a day empty if she doesn't work that day.</p>
${[1, 2, 3, 4, 5, 6, 7].map((d) => html`<div class="row" style="grid-template-columns:140px minmax(0,1fr);align-items:center"><label for="h${d}" style="margin:10px 0 0">${DAY_NAMES[d]}</label>
<input id="h${d}" name="h${d}" value="${s.hours[d] || ''}" placeholder="Closed" style="margin-top:10px"></div>`)}</div>
<div class="card"><h3>Booking rules</h3>
<label>When can clients book online?</label>
<label class="check" style="margin:6px 0 0"><input type="radio" name="bookAhead" value="next_day" ${s.bookAhead === 'next_day' ? raw('checked') : ''}> <span>Only the day before: each day, clients can book tomorrow's open times (on Monday they see Tuesday)</span></label>
<label class="check" style="margin:6px 0 0"><input type="radio" name="bookAhead" value="window" ${s.bookAhead !== 'next_day' ? raw('checked') : ''}> <span>Further ahead, using the two "Book at least" and "Book up to" numbers below</span></label>
<p class="muted small" style="margin:6px 0 0">You can always book a client for any day yourself from the Schedule page.</p>
<div class="row">
<div><label for="r1">Session length (minutes)</label><input id="r1" name="slotMinutes" type="number" min="10" max="240" value="${s.slotMinutes}"></div>
<div><label for="r2">Break between sessions (minutes)</label><input id="r2" name="bufferMinutes" type="number" min="0" max="120" value="${s.bufferMinutes}"></div>
<div><label for="r3">Book at least (hours ahead, "further ahead" only)</label><input id="r3" name="noticeHours" type="number" min="0" max="336" value="${s.noticeHours}"></div>
<div><label for="r4">Book up to (days ahead, "further ahead" only)</label><input id="r4" name="windowDays" type="number" min="1" max="120" value="${s.windowDays}"></div>
<div><label for="r5">Online cancelling closes (hours before)</label><input id="r5" name="cancelHours" type="number" min="0" max="336" value="${s.cancelHours}"></div></div>
<label>Session types clients can book</label><div class="kinds">${Object.entries(KIND_LABEL).map(([k, l]) => html`<label class="check" style="margin:0 14px 0 0"><input type="checkbox" name="kind_${k}" ${s.kinds.includes(k) ? raw('checked') : ''}> <span>${l}</span></label>`)}</div>
<div class="row"><div><label for="r6">Zoom link (sent in Zoom confirmations)</label><input id="r6" name="zoomLink" value="${s.zoomLink}" placeholder="https://zoom.us/j/..."></div>
<div><label for="r7">Address (sent in in-person confirmations)</label><input id="r7" name="address" value="${s.address}"></div></div>
<label class="check" style="margin:18px 0 0"><input type="checkbox" name="enabled" ${s.enabled ? raw('checked') : ''}> <span>Online booking is on</span></label></div>
<button>Save</button></form>`));
  });

  r.post('/schedule/hours', (req, res) => {
    const s = getSettings(db, C().id);
    const hours = {};
    try {
      for (const d of [1, 2, 3, 4, 5, 6, 7]) { const v = String(req.body[`h${d}`] || '').trim(); parseRanges(v); hours[d] = v; }
    } catch (err) {
      return res.redirect(303, withMsg('/admin/schedule/hours', `Not saved: ${err.message}`));
    }
    const num = (k, lo, hi) => { const n = Number.parseInt(req.body[k], 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : s[k]; };
    const kinds = Object.keys(KIND_LABEL).filter((k) => req.body[`kind_${k}`]);
    saveSettings(db, C().id, {
      ...s, hours, bookAhead: req.body.bookAhead === 'window' ? 'window' : 'next_day', enabled: Boolean(req.body.enabled), kinds: kinds.length ? kinds : ['phone'],
      slotMinutes: num('slotMinutes', 10, 240), bufferMinutes: num('bufferMinutes', 0, 120), noticeHours: num('noticeHours', 0, 336),
      windowDays: num('windowDays', 1, 120), cancelHours: num('cancelHours', 0, 336),
      zoomLink: String(req.body.zoomLink || '').trim(), address: String(req.body.address || '').trim(),
    });
    res.redirect(303, withMsg('/admin/schedule', 'Hours and rules saved.'));
  });

  // ---------- Google Calendar sign-in ----------
  const stateSig = (ts) => crypto.createHmac('sha256', config.sessionSecret).update(`google:${ts}`).digest('base64url');
  r.get('/google/connect', (req, res) => {
    if (!configStatus().google) return res.redirect(303, withMsg('/admin/schedule', 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.'));
    const ts = String(Date.now());
    res.redirect(google.authUrl(`${ts}.${stateSig(ts)}`));
  });

  r.get('/google/callback', async (req, res) => {
    const [ts, sig] = String(req.query.state || '').split('.');
    if (!ts || sig !== stateSig(ts) || Date.now() - Number(ts) > 15 * 60_000) return res.redirect(303, withMsg('/admin/schedule', 'Google sign-in expired. Please try again.'));
    if (req.query.error || !req.query.code) return res.redirect(303, withMsg('/admin/schedule', 'Google Calendar was not connected.'));
    try {
      const email = await google.connect(ctx, String(req.query.code));
      res.redirect(303, withMsg('/admin/schedule', `Connected to Google Calendar${email ? ` (${email})` : ''}.`));
    } catch (err) {
      res.redirect(303, withMsg('/admin/schedule', err.message));
    }
  });

  r.post('/google/disconnect', (req, res) => {
    google.disconnect(ctx);
    res.redirect(303, withMsg('/admin/schedule', 'Google Calendar disconnected.'));
  });

  // ---------- setup checklist ----------
  r.get('/setup', (req, res) => {
    const st = configStatus();
    const row = (ok, label, help) => html`<tr><td style="width:120px">${ok ? pill('paid', 'Done') : pill('failed', 'To do')}</td><td><b>${label}</b></td><td class="muted small">${help}</td></tr>`;
    res.send(render(req, 'Setup', html`${top('Setup', 'Everything should say Done before real clients use it.')}
<div class="tablewrap"><table>
${row(st.publicUrl, 'Public web address', `PUBLIC_URL = ${config.publicUrl}`)}
${row(st.admin, 'Dashboard password', 'ADMIN_PASSWORD and SESSION_SECRET')}
${row(st.twilio, 'Twilio phone number', 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER')}
${row(st.coachPhone, "Her phone (calls forward here)", `COACH_PHONE = ${formatPhone(C().forward_phone) || 'not set'}`)}
${row(st.stripe, 'Stripe (cards)', 'STRIPE_SECRET_KEY')}
${row(st.stripeWebhook, 'Stripe webhook', 'STRIPE_WEBHOOK_SECRET')}
${row(st.email, 'Email sending', 'EMAIL_FROM plus RESEND_API_KEY or SMTP_* settings')}
${row(Boolean(google.account(ctx)), 'Google Calendar', st.google ? 'Connect on the Schedule page' : 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then connect on the Schedule page')}
${row(st.sms, 'Texting new callers', 'SMS_ENABLED=true after Twilio approves the texting registration (A2P 10DLC); optional TWILIO_MESSAGING_SERVICE_SID')}
</table></div>
<h2>Paste these into Twilio and Stripe</h2>
<div class="card"><p>Twilio → Phone Numbers → your number → "A call comes in" (Webhook, HTTP POST):<br><code>${config.publicUrl}/twilio/voice</code></p>
<p>Google Cloud → APIs &amp; Services → Credentials → OAuth client → Authorized redirect URI:<br><code>${config.publicUrl}/admin/google/callback</code></p>
<p>Stripe → Developers → Webhooks → Add endpoint:<br><code>${config.publicUrl}/stripe/webhook</code><br>
<span class="muted">Events: checkout.session.completed, payment_intent.succeeded, payment_intent.payment_failed</span></p></div>
<h2>Settings in use</h2><div class="card">Coach: ${C().name} · Time zone: ${C().timezone} · Business number: ${formatPhone(C().business_number) || 'not set'}
· Call screening: ${config.twilio.screenCalls ? 'on' : 'off'} · Call-out PIN: ${C().outbound_pin ? 'set' : 'not set'} · Billing: Mondays ${config.billing.hour}:00 ${config.billing.enabled ? '' : '(automatic billing OFF)'}</div>
<h2>Recent emails</h2>${sentLog.length ? html`<div class="tablewrap"><table class="stack">${sentLog.map((e) => html`<tr><td>${fmtDateTime(e.at, tz())}</td><td>${e.to}</td><td>${e.subject}</td></tr>`)}</table></div>` : empty('No emails since the last restart.')}`));
  });

  return r;
}
