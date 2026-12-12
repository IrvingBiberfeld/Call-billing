import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, fakeStripe, COACH_PHONE, BUSINESS } from './helpers.js';
import { config } from '../src/config.js';
import { roundMinutes, rateFor, priceMinutes } from '../src/pricing.js';
import { runBilling, finishCardSetup } from '../src/billing.js';
import { upsertClient } from '../src/db.js';
import { sentLog } from '../src/mailer.js';

const CLIENT_PHONE = '+15551112222';
const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();

test('rounds to the nearest minute', () => {
  assert.equal(roundMinutes(29), 0);
  assert.equal(roundMinutes(30), 1);
  assert.equal(roundMinutes(149), 2);
  assert.equal(roundMinutes(150), 3);
});

test('uses the rate in effect on the day of the session', async () => {
  const t = await setup();
  const dec = rateFor(t.db, t.coach, 'phone', '2026-12-31T20:00:00Z');
  const jan = rateFor(t.db, t.coach, 'phone', '2027-01-02T20:00:00Z');
  assert.equal(priceMinutes(dec, 45), 15000);
  assert.equal(priceMinutes(jan, 45), 18000);
  assert.equal(priceMinutes(rateFor(t.db, t.coach, 'zoom', '2026-12-10T20:00:00Z'), 45), 18000);
  assert.equal(priceMinutes(rateFor(t.db, t.coach, 'in_person', '2027-02-01T20:00:00Z'), 45), 20000);
  // 11 pm New York on Dec 31 is already Jan 1 in UTC, but the old rate still applies
  assert.equal(priceMinutes(rateFor(t.db, t.coach, 'phone', '2027-01-01T04:00:00Z'), 45), 15000);
  assert.equal(priceMinutes(dec, 10), 3333);
  t.close();
});

test('incoming call from a known client: forwarded, screened, timed, billed minutes', async () => {
  const t = await setup();
  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: CLIENT_PHONE });

  let res = await t.post('/twilio/voice', { CallSid: 'CA1', From: CLIENT_PHONE, To: BUSINESS });
  let xml = await res.text();
  assert.match(xml, /<Dial[^>]*callerId="\+15551112222"/);
  assert.match(xml, /<Number url="\/twilio\/screen\?parent=CA1">\+15550000001<\/Number>/);

  res = await t.post('/twilio/screen?parent=CA1', { CallSid: 'CA1-child' });
  assert.match(await res.text(), /Call from Jane Client\. Press any key/);

  await t.post('/twilio/screen-accept?parent=CA1', { Digits: '1' });
  t.db.prepare('UPDATE calls SET accepted_at=? WHERE call_sid=?').run(minutesAgo(10.4), 'CA1');

  res = await t.post('/twilio/dial-done', { CallSid: 'CA1', DialCallStatus: 'completed', DialCallDuration: '640' });
  assert.match(await res.text(), /<Hangup\/>/);
  const call = t.db.prepare('SELECT * FROM calls WHERE call_sid=?').get('CA1');
  assert.equal(call.client_id, client.id);
  assert.equal(call.status, 'completed');
  assert.equal(call.billable_minutes, 10);
  t.close();
});

test('her voicemail picking up (no key pressed) is not billed and caller can leave a message', async () => {
  const t = await setup();
  await t.post('/twilio/voice', { CallSid: 'CA2', From: CLIENT_PHONE, To: BUSINESS });
  const res = await t.post('/twilio/dial-done', { CallSid: 'CA2', DialCallStatus: 'completed', DialCallDuration: '40' });
  const xml = await res.text();
  assert.match(xml, /<Record/);
  await t.post('/twilio/voicemail-done', { CallSid: 'CA2', RecordingUrl: 'https://api.twilio.com/rec/RE1' });
  const call = t.db.prepare('SELECT * FROM calls WHERE call_sid=?').get('CA2');
  assert.equal(call.billable_minutes, 0);
  assert.equal(call.status, 'voicemail');
  t.close();
});

test('unknown caller is still forwarded, flagged, and linked once they sign up', async () => {
  const t = await setup();
  const res = await t.post('/twilio/voice', { CallSid: 'CA3', From: '+15553334444', To: BUSINESS });
  assert.match(await res.text(), /<Dial/);
  assert.match(await (await t.post('/twilio/screen?parent=CA3', {})).text(), /unknown caller/);
  assert.equal(t.db.prepare('SELECT client_id FROM calls WHERE call_sid=?').get('CA3').client_id, null);

  const signup = await t.post('/join/mom', { name: 'New Person', email: 'new@example.com', phone: '(555) 333-4444', agree: 'on' });
  assert.equal(signup.status, 303);
  assert.equal(signup.headers.get('location'), 'https://checkout.stripe.test/cs_1');
  const linked = t.db.prepare('SELECT c.name FROM calls JOIN clients c ON c.id = calls.client_id WHERE call_sid=?').get('CA3');
  assert.equal(linked.name, 'New Person');
  const create = t.stripe.calls.find((c) => c[0] === 'checkout.create')[1];
  assert.equal(create.mode, 'setup');
  t.close();
});

test('she calls out from her flip phone using a client code; billed from the call length', async () => {
  const t = await setup();
  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: CLIENT_PHONE });
  let res = await t.post('/twilio/voice', { CallSid: 'CA4', From: COACH_PHONE, To: BUSINESS });
  assert.match(await res.text(), /client code/);

  res = await t.post('/twilio/out-dial', { CallSid: 'CA4', From: COACH_PHONE, Digits: String(client.code) });
  const xml = await res.text();
  assert.match(xml, /callerId="\+15550009999"/);
  assert.match(xml, /<Number>\+15551112222<\/Number>/);

  await t.post('/twilio/dial-done', { CallSid: 'CA4', DialCallStatus: 'completed', DialCallDuration: '1530' });
  const call = t.db.prepare('SELECT * FROM calls WHERE call_sid=?').get('CA4');
  assert.equal(call.direction, 'outbound');
  assert.equal(call.client_id, client.id);
  assert.equal(call.billable_minutes, 26);

  // Someone else can't use the call-out menu.
  res = await t.post('/twilio/out-dial', { CallSid: 'CA5', From: '+15557778888', Digits: String(client.code) });
  assert.doesNotMatch(await res.text(), /<Dial/);
  t.close();
});

test('call-out PIN is required when set', async () => {
  const t = await setup();
  t.coach.outbound_pin = '4321';
  let xml = await (await t.post('/twilio/voice', { CallSid: 'CA6', From: COACH_PHONE })).text();
  assert.match(xml, /PIN/);
  xml = await (await t.post('/twilio/out-pin', { CallSid: 'CA6', From: COACH_PHONE, Digits: '0000' })).text();
  assert.match(xml, /not correct/);
  xml = await (await t.post('/twilio/out-pin', { CallSid: 'CA6', From: COACH_PHONE, Digits: '4321' })).text();
  assert.match(xml, /client code/);
  t.close();
});

test('rejects requests without a valid Twilio signature', async () => {
  const t = await setup();
  config.twilio.validateSignatures = true;
  config.twilio.authToken = 'tok';
  const res = await t.post('/twilio/voice', { CallSid: 'CAX', From: CLIENT_PHONE });
  assert.equal(res.status, 403);
  config.twilio.validateSignatures = false;
  t.close();
});

function seedWeek(t, client) {
  // Week of Mon Dec 7 – Sun Dec 13, 2026 (New York)
  t.db.prepare(`INSERT INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at, duration_seconds, billable_minutes)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(t.coach.id, client.id, 'CW1', 'inbound', client.phone, 'completed', '2026-12-08T15:00:00.000Z', 2700, 45);
  t.db.prepare(`INSERT INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at, duration_seconds, billable_minutes, waived)
    VALUES (?,?,?,?,?,?,?,?,?,1)`).run(t.coach.id, client.id, 'CW2', 'inbound', client.phone, 'completed', '2026-12-09T15:00:00.000Z', 600, 10);
  t.db.prepare(`INSERT INTO sessions (coach_id, client_id, kind, occurred_at, minutes) VALUES (?,?,?,?,?)`)
    .run(t.coach.id, client.id, 'zoom', '2026-12-10T17:00:00.000Z', 30);
  // This week's call must wait for next Monday.
  t.db.prepare(`INSERT INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at, duration_seconds, billable_minutes)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(t.coach.id, client.id, 'CW3', 'inbound', client.phone, 'completed', '2026-12-14T16:00:00.000Z', 600, 10);
}

const withCard = (t, name = 'Jane Client') => {
  const c = upsertClient(t.db, t.coach.id, { name, email: 'jane@example.com', phone: CLIENT_PHONE });
  t.db.prepare(`UPDATE clients SET stripe_customer_id='cus_1', stripe_payment_method_id='pm_1', card_brand='visa', card_last4='4242' WHERE id=?`).run(c.id);
  return c;
};

test('weekly billing: waits until Monday 8am, charges last week once, emails an itemized receipt', async () => {
  const t = await setup();
  const client = withCard(t);
  seedWeek(t, client);

  // Monday Dec 14, 7:30 am New York = 12:30 UTC: too early
  let out = await runBilling(t.ctx, { now: new Date('2026-12-14T12:30:00Z') });
  assert.equal(out.skipped, 'not due yet');

  out = await runBilling(t.ctx, { now: new Date('2026-12-14T13:05:00Z') });
  assert.equal(out.results.length, 1);
  const charge = t.db.prepare('SELECT * FROM charges').get();
  assert.equal(charge.amount_cents, 15000 + 12000); // 45 min phone @150/45 + 30 min zoom @180/45
  assert.equal(charge.status, 'paid');
  const pi = t.stripe.calls.find((c) => c[0] === 'pi.create');
  assert.equal(pi[1].off_session, true);
  assert.equal(pi[1].amount, 27000);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM charge_items WHERE charge_id=?').get(charge.id).n, 2);
  assert.equal(t.db.prepare(`SELECT charge_id FROM calls WHERE call_sid='CW3'`).get().charge_id, null);
  assert.ok(sentLog.some((e) => e.to === 'jane@example.com' && /Receipt/.test(e.subject)));

  out = await runBilling(t.ctx, { now: new Date('2026-12-14T15:00:00Z') });
  assert.equal(out.skipped, 'already ran');
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM charges').get().n, 1);
  t.close();
});

test('declined card: marked unpaid, client emailed, charged again after updating card', async () => {
  const stripe = fakeStripe({ decline: true });
  const t = await setup({ stripe });
  const client = withCard(t);
  seedWeek(t, client);
  await runBilling(t.ctx, { now: new Date('2026-12-15T13:05:00Z') }); // Tuesday: catches up
  let charge = t.db.prepare('SELECT * FROM charges').get();
  assert.equal(charge.status, 'failed');
  assert.ok(sentLog.some((e) => /Action needed/.test(e.subject)));

  const admin = await adminCookie(t);
  const overview = await (await t.get('/admin', { cookie: admin })).text();
  assert.match(overview, /declined/);

  stripe.decline = false;
  stripe.session = {
    mode: 'setup', status: 'complete', customer: 'cus_1',
    setup_intent: { payment_method: { id: 'pm_2', card: { brand: 'mastercard', last4: '5555' } } },
  };
  const res = await t.get(`/portal/${client.portal_token}/card-done?session_id=cs_1`);
  assert.equal(res.status, 302);
  charge = t.db.prepare('SELECT * FROM charges').get();
  assert.equal(charge.status, 'paid');
  assert.equal(t.db.prepare('SELECT card_last4 FROM clients WHERE id=?').get(client.id).card_last4, '5555');
  const portal = await (await t.get(`/portal/${client.portal_token}`)).text();
  assert.match(portal, /Mastercard ending 5555/);
  assert.match(portal, /Zoom session/);
  t.close();
});

test('client with no card: charge is marked "no card" and they get an add-card email', async () => {
  const t = await setup();
  const client = upsertClient(t.db, t.coach.id, { name: 'No Card', email: 'nc@example.com', phone: CLIENT_PHONE });
  seedWeek(t, client);
  await runBilling(t.ctx, { now: new Date('2026-12-14T14:00:00Z') });
  assert.equal(t.db.prepare('SELECT status FROM charges').get().status, 'no_card');
  assert.ok(sentLog.some((e) => e.to === 'nc@example.com' && /Action needed/.test(e.subject)));
  t.close();
});

async function adminCookie(t) {
  const res = await t.post('/admin/login', { password: 'secret-pass' });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie').split(';')[0];
}

test('dashboard needs the password; pages render; manual Zoom session and rate change', async () => {
  const t = await setup();
  assert.equal((await t.get('/admin')).status, 302);
  assert.equal((await t.post('/admin/login', { password: 'wrong' })).headers.get('location'), '/admin/login?bad=1');
  const cookie = await adminCookie(t);
  const client = withCard(t);
  for (const p of ['/admin', '/admin/calls', '/admin/clients', `/admin/clients/${client.id}`, '/admin/sessions', '/admin/charges', '/admin/rates', '/admin/setup']) {
    const res = await t.get(p, { cookie });
    assert.equal(res.status, 200, p);
  }
  await t.post('/admin/sessions', { client_id: client.id, kind: 'in_person', date: '2027-01-05', time: '10:00', minutes: '45' }, { cookie });
  const s = t.db.prepare('SELECT * FROM sessions').get();
  assert.equal(s.occurred_at, '2027-01-05T15:00:00.000Z');
  assert.equal(priceMinutes(rateFor(t.db, t.coach, s.kind, s.occurred_at), s.minutes), 20000);

  await t.post('/admin/rates', { kind: 'phone', dollars: '200', block: '45', from: '2027-06-01' }, { cookie });
  assert.equal(priceMinutes(rateFor(t.db, t.coach, 'phone', '2027-06-02T15:00:00Z'), 45), 20000);

  const signup = await (await t.get('/join/mom')).text();
  assert.match(signup, /\$150<\/span> <span class="per">per 45 minutes/);
  assert.match(signup, /\$180<\/span>/);
  t.close();
});

function fakeTwilio() {
  const sent = [];
  return { sent, messages: { create: async (p) => { sent.push(p); return { sid: `SM${sent.length}` }; } } };
}

async function talkedCall(t, sid, from) {
  await t.post('/twilio/voice', { CallSid: sid, From: from, To: BUSINESS });
  await t.post(`/twilio/screen-accept?parent=${sid}`, { Digits: '1' });
  t.db.prepare('UPDATE calls SET accepted_at=? WHERE call_sid=?').run(minutesAgo(20), sid);
  await t.post('/twilio/dial-done', { CallSid: sid, DialCallStatus: 'completed' });
  await new Promise((ok) => setTimeout(ok, 20)); // the text is sent in the background
}

test('new caller: goes straight through, gets the signup link by text once, call is billed after signup', async () => {
  const t = await setup();
  t.ctx.twilio = fakeTwilio();
  config.sms.enabled = true;
  try {
    const xml = await (await t.post('/twilio/voice', { CallSid: 'CN0', From: '+15556667777', To: BUSINESS })).text();
    assert.match(xml, /we'll text you a link/);
    assert.match(xml, /<Dial/);

    await talkedCall(t, 'CN1', '+15556667777');
    assert.equal(t.ctx.twilio.sent.length, 1);
    const text = t.ctx.twilio.sent[0];
    assert.equal(text.to, '+15556667777');
    assert.equal(text.from, BUSINESS);
    assert.match(text.body, /https:\/\/billing\.example\.com\/join\/mom\?phone=%2B15556667777/);
    assert.match(text.body, /Reply STOP/);

    await talkedCall(t, 'CN2', '+15556667777'); // second call: no automatic repeat
    assert.equal(t.ctx.twilio.sent.length, 1);

    // Dashboard shows them and can resend.
    const cookie = await adminCookie(t);
    const overview = await (await t.get('/admin', { cookie })).text();
    assert.match(overview, /haven&#39;t signed up|haven't signed up/);
    assert.match(overview, /Signup link texted/);
    const id = t.db.prepare(`SELECT id FROM calls WHERE call_sid='CN1'`).get().id;
    await t.post(`/admin/calls/${id}/text`, {}, { cookie });
    assert.equal(t.ctx.twilio.sent.length, 2);

    // Signup page link has their phone filled in.
    const join = await (await t.get('/join/mom?phone=%2B15556667777')).text();
    assert.match(join, /value="\(555\) 666-7777"/);

    // They sign up: both calls attach to them and are billed the next Monday.
    const client = upsertClient(t.db, t.coach.id, { name: 'New Caller', email: 'nc@example.com', phone: '+15556667777' });
    const n = t.db.prepare('SELECT COUNT(*) n FROM calls WHERE client_id=?').get(client.id).n;
    assert.equal(n, 3);
  } finally {
    config.sms.enabled = false;
    t.close();
  }
});

test('known clients get no text, and nothing is texted while texting is off', async () => {
  const t = await setup();
  t.ctx.twilio = fakeTwilio();
  upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: CLIENT_PHONE });
  config.sms.enabled = true;
  await talkedCall(t, 'CK1', CLIENT_PHONE);
  config.sms.enabled = false;
  await talkedCall(t, 'CK2', '+15558889999');
  assert.equal(t.ctx.twilio.sent.length, 0);
  const xml = await (await t.post('/twilio/voice', { CallSid: 'CK3', From: '+15558889990', To: BUSINESS })).text();
  assert.doesNotMatch(xml, /text you/);
  assert.equal((await t.get('/privacy')).status, 200);
  assert.equal((await t.get('/terms')).status, 200);
  t.close();
});
