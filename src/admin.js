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
    const LABELS = { admin: 'dashboard password', twilio: 'Twilio number', coachPhone: "her phone number", stripe: 'Stripe', stripeWebhook: 'Stripe webhook', email: 'email sending', publicUrl: 'web address', sms: 'texting (waiting for Twilio approval)' };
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
    const rows = db.prepare('SELECT * FROM clients WHERE coach_id=? ORDER BY active DESC, name').all(C().id);
    res.send(render(req, 'Clients', html`${top('Clients')}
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
${sessions.map((s) => html`<tr><td class="nowrap">${fmtDateTime(s.occurred_at, tz())}</td><td>${who(getClient(db, s.client_id))}</td><td>${pill('', s.kind === 'zoom' ? 'Zoom' : 'In person')}</td>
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
${row(st.sms, 'Texting new callers', 'SMS_ENABLED=true after Twilio approves the texting registration (A2P 10DLC); optional TWILIO_MESSAGING_SERVICE_SID')}
</table></div>
<h2>Paste these into Twilio and Stripe</h2>
<div class="card"><p>Twilio → Phone Numbers → your number → "A call comes in" (Webhook, HTTP POST):<br><code>${config.publicUrl}/twilio/voice</code></p>
<p>Stripe → Developers → Webhooks → Add endpoint:<br><code>${config.publicUrl}/stripe/webhook</code><br>
<span class="muted">Events: checkout.session.completed, payment_intent.succeeded, payment_intent.payment_failed</span></p></div>
<h2>Settings in use</h2><div class="card">Coach: ${C().name} · Time zone: ${C().timezone} · Business number: ${formatPhone(C().business_number) || 'not set'}
· Call screening: ${config.twilio.screenCalls ? 'on' : 'off'} · Call-out PIN: ${C().outbound_pin ? 'set' : 'not set'} · Billing: Mondays ${config.billing.hour}:00 ${config.billing.enabled ? '' : '(automatic billing OFF)'}</div>
<h2>Recent emails</h2>${sentLog.length ? html`<div class="tablewrap"><table class="stack">${sentLog.map((e) => html`<tr><td>${fmtDateTime(e.at, tz())}</td><td>${e.to}</td><td>${e.subject}</td></tr>`)}</table></div>` : empty('No emails since the last restart.')}`));
  });

  return r;
}
