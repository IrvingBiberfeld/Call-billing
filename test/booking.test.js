import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { setup } from './helpers.js';
import { config } from '../src/config.js';
import { upsertClient } from '../src/db.js';
import { listSlots, createBooking, parseRanges, saveSettings, getSettings, setSlot, cancelBooking } from '../src/booking.js';
import { clearBusyCache } from '../src/google.js';
import { sentLog } from '../src/mailer.js';

const TZ = 'America/New_York';
// Next Monday at 00:00 New York, at least a day away, so notice rules don't interfere.
const nextMonday = () => DateTime.now().setZone(TZ).startOf('week').plus({ weeks: 1 });
const at = (d, h, m = 0) => d.set({ hour: h, minute: m }).toUTC().toISO();
// Most tests book a week or more ahead, so they switch to the "further ahead" rule.
const furtherAhead = (t) => saveSettings(t.db, t.coach.id, { ...getSettings(t.db, t.coach.id), bookAhead: 'window' });

test('parses weekly hours', () => {
  assert.deepEqual(parseRanges('10:00-13:00, 2pm-6pm'), [[600, 780], [840, 1080]]);
  assert.deepEqual(parseRanges(''), []);
  assert.throws(() => parseRanges('13:00-10:00'));
  assert.throws(() => parseRanges('lunch'));
});

test('slots come from her weekly hours: 45 minutes with a 15 minute break', async () => {
  const t = await setup();
  furtherAhead(t);
  const mon = nextMonday();
  const slots = await listSlots(t.ctx, { from: mon.toJSDate(), days: 1 });
  // 10:00-13:00 -> 10, 11, 12 ; 14:00-18:00 -> 2, 3, 4, 5
  assert.deepEqual(slots.map((s) => DateTime.fromISO(s.start).setZone(TZ).toFormat('H:mm')), ['10:00', '11:00', '12:00', '14:00', '15:00', '16:00', '17:00']);
  assert.equal(DateTime.fromISO(slots[0].end).diff(DateTime.fromISO(slots[0].start), 'minutes').minutes, 45);
  const sat = await listSlots(t.ctx, { from: mon.plus({ days: 5 }).toJSDate(), days: 1 });
  assert.equal(sat.length, 0);
  t.close();
});

test('coach can close a normal time, open an extra one, and change weekly hours', async () => {
  const t = await setup();
  furtherAhead(t);
  const mon = nextMonday();
  setSlot(t.ctx, at(mon, 10), 'closed');
  setSlot(t.ctx, at(mon, 19), 'open');
  let times = (await listSlots(t.ctx, { from: mon.toJSDate(), days: 1 })).map((s) => s.start);
  assert.ok(!times.includes(at(mon, 10)));
  assert.ok(times.includes(at(mon, 19)));
  const admin = await listSlots(t.ctx, { from: mon.toJSDate(), days: 1, admin: true });
  assert.equal(admin.find((s) => s.start === at(mon, 10)).state, 'closed');

  saveSettings(t.db, t.coach.id, { ...getSettings(t.db, t.coach.id), hours: { ...getSettings(t.db, t.coach.id).hours, 1: '9:00-10:00' } });
  times = (await listSlots(t.ctx, { from: mon.toJSDate(), days: 1 })).map((s) => s.start);
  assert.deepEqual(times, [at(mon, 9), at(mon, 19)]);
  t.close();
});

function fakeGoogle(busy) {
  const calls = [];
  const http = async (url, opts) => {
    calls.push([url, opts]);
    const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
    if (url.includes('oauth2.googleapis.com/token')) return json({ access_token: 'at', expires_in: 3600, refresh_token: 'rt', id_token: `x.${Buffer.from(JSON.stringify({ email: 'coach@gmail.com' })).toString('base64url')}.y` });
    if (url.endsWith('/freeBusy')) return json({ calendars: { primary: { busy } } });
    if (url.includes('/events') && opts.method === 'POST') return json({ id: 'evt123' });
    if (opts.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
    return json({}, 404);
  };
  return { http, calls };
}

test('Google Calendar: busy times are hidden, bookings are added and removed', async () => {
  const t = await setup();
  furtherAhead(t);
  config.google.clientId = 'cid'; config.google.clientSecret = 'secret';
  const mon = nextMonday();
  const g = fakeGoogle([{ start: at(mon, 11, 30), end: at(mon, 12, 30) }]);
  t.ctx.http = g.http;
  clearBusyCache();
  const { connect } = await import('../src/google.js');
  assert.equal(await connect(t.ctx, 'code'), 'coach@gmail.com');

  const slots = await listSlots(t.ctx, { from: mon.toJSDate(), days: 1, admin: true });
  assert.equal(slots.find((s) => s.start === at(mon, 11)).state, 'busy'); // 11:00-11:45 overlaps 11:30
  assert.equal(slots.find((s) => s.start === at(mon, 12)).state, 'busy');
  assert.equal(slots.find((s) => s.start === at(mon, 10)).state, 'open');

  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: '+15551112222' });
  const b = await createBooking(t.ctx, { clientId: client.id, startsAt: at(mon, 10), kind: 'zoom' });
  assert.equal(b.google_event_id, 'evt123');
  const ev = JSON.parse(g.calls.find(([u, o]) => u.includes('/events') && o.method === 'POST')[1].body);
  assert.equal(ev.summary, 'Zoom session: Jane Client');
  assert.equal(ev.start.dateTime, at(mon, 10));
  assert.ok(sentLog.some((e) => e.to === 'jane@example.com' && /Booked: Zoom session/.test(e.subject)));

  // The taken time disappears for others; booking it again fails.
  assert.ok(!(await listSlots(t.ctx, { from: mon.toJSDate(), days: 1 })).some((s) => s.start === at(mon, 10)));
  await assert.rejects(createBooking(t.ctx, { clientId: client.id, startsAt: at(mon, 10), kind: 'phone' }), /taken|available/);
  // Busy or closed times can't be booked by clients.
  await assert.rejects(createBooking(t.ctx, { clientId: client.id, startsAt: at(mon, 11), kind: 'phone' }), /available/);

  await cancelBooking(t.ctx, b.id);
  assert.ok(g.calls.some(([u, o]) => o.method === 'DELETE' && u.endsWith('/events/evt123')));
  assert.ok((await listSlots(t.ctx, { from: mon.toJSDate(), days: 1 })).some((s) => s.start === at(mon, 10)));
  config.google.clientId = ''; config.google.clientSecret = '';
  t.close();
});

test('client books from their page, sees it, and can cancel only until the cutoff', async () => {
  const t = await setup();
  furtherAhead(t);
  const mon = nextMonday();
  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: '+15551112222' });
  const page = await (await t.get(`/portal/${client.portal_token}/book`)).text();
  assert.match(page, /Pick a time/);
  assert.ok(page.includes(`value="${at(mon, 14)}"`));

  let res = await t.post(`/portal/${client.portal_token}/book`, { kind: 'phone', starts_at: at(mon, 14) });
  assert.equal(res.headers.get('location'), `/portal/${client.portal_token}?booked=1`);
  const portal = await (await t.get(`/portal/${client.portal_token}?booked=1`)).text();
  assert.match(portal, /You are booked/);
  assert.match(portal, /please call \(555\) 000-9999/);

  const b = t.db.prepare('SELECT * FROM bookings').get();
  res = await t.post(`/portal/${client.portal_token}/bookings/${b.id}/cancel`, {});
  assert.equal(t.db.prepare('SELECT status FROM bookings WHERE id=?').get(b.id).status, 'cancelled');

  // Too close to the start: coach books it for 2 hours from now; client cannot cancel online.
  const soon = DateTime.now().plus({ hours: 2 }).startOf('hour').toUTC().toISO();
  const b2 = await createBooking(t.ctx, { clientId: client.id, startsAt: soon, kind: 'phone', byCoach: true });
  await assert.rejects(cancelBooking(t.ctx, b2.id), /too soon/);
  t.close();
});

test('dashboard schedule: close a time, book for a client, bill an in-person booking', async () => {
  const t = await setup();
  const res = await t.post('/admin/login', { password: 'secret-pass' });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const mon = nextMonday();
  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: '+15551112222' });
  for (const p of ['/admin/schedule', '/admin/schedule?week=2', '/admin/schedule/hours', `/admin/clients/${client.id}`, '/admin']) {
    assert.equal((await t.get(p, { cookie })).status, 200, p);
  }
  await t.post('/admin/schedule/slot', { starts_at: at(mon, 15), state: 'closed' }, { cookie });
  assert.equal(t.db.prepare('SELECT state FROM slot_overrides').get().state, 'closed');

  await t.post('/admin/schedule/hours', { h1: 'nonsense', slotMinutes: '45' }, { cookie });
  assert.equal(getSettings(t.db, t.coach.id).hours[1], '10:00-13:00, 14:00-18:00'); // bad input not saved

  await t.post('/admin/bookings', { client_id: client.id, date: '2026-01-05', time: '10:00', kind: 'in_person' }, { cookie });
  const b = t.db.prepare('SELECT * FROM bookings').get();
  assert.equal(b.booked_by, 'coach');
  await t.post(`/admin/bookings/${b.id}/bill`, {}, { cookie });
  const s = t.db.prepare('SELECT * FROM sessions').get();
  assert.equal(s.minutes, 45);
  assert.equal(s.kind, 'in_person');
  t.close();
});

test('day-before booking (default): clients only see and book tomorrow', async () => {
  const t = await setup();
  assert.equal(getSettings(t.db, t.coach.id).bookAhead, 'next_day');
  const every = '10:00-13:00';
  saveSettings(t.db, t.coach.id, { ...getSettings(t.db, t.coach.id), hours: { 1: every, 2: every, 3: every, 4: every, 5: every, 6: every, 7: every } });
  const tomorrow = DateTime.now().setZone(TZ).startOf('day').plus({ days: 1 });
  const later = tomorrow.plus({ days: 1 });

  const slots = await listSlots(t.ctx, { days: 28 });
  assert.deepEqual(slots.map((s) => s.start), [at(tomorrow, 10), at(tomorrow, 11), at(tomorrow, 12)]);
  // Late in the evening, all of tomorrow is still open (no notice rule in this mode).
  const lateTonight = DateTime.now().setZone(TZ).set({ hour: 23, minute: 30 }).toJSDate();
  assert.equal((await listSlots(t.ctx, { now: lateTonight })).length, 3);
  // The dashboard still shows every day.
  assert.ok((await listSlots(t.ctx, { from: later.toJSDate(), days: 1, admin: true })).some((s) => s.start === at(later, 10)));

  const client = upsertClient(t.db, t.coach.id, { name: 'Jane Client', email: 'jane@example.com', phone: '+15551112222' });
  const page = await (await t.get(`/portal/${client.portal_token}/book`)).text();
  assert.match(page, /book tomorrow/);
  assert.ok(page.includes(`value="${at(tomorrow, 10)}"`));
  assert.ok(!page.includes(`value="${at(later, 10)}"`));
  await assert.rejects(createBooking(t.ctx, { clientId: client.id, startsAt: at(later, 10), kind: 'phone' }), /available/);
  const b = await createBooking(t.ctx, { clientId: client.id, startsAt: at(tomorrow, 11), kind: 'phone' });
  assert.equal(b.starts_at, at(tomorrow, 11));
  // She can still book any day for a client.
  await createBooking(t.ctx, { clientId: client.id, startsAt: at(later, 10), kind: 'phone', byCoach: true });
  t.close();
});
