import { DateTime } from 'luxon';
import { getClient, nowIso } from './db.js';
import { busyTimes, addEvent, removeEvent } from './google.js';
import { trySendEmail } from './mailer.js';
import { bookingEmail, bookingCancelledEmail, newBookingAdminEmail } from './emails.js';
import { config } from './config.js';

// Her normal weekly hours and booking rules. Editable on the dashboard's Schedule page.
// Days: 1 = Monday ... 7 = Sunday. Each day is a list like "10:00-13:00, 14:00-18:00" ("" = closed).
export const DEFAULT_SETTINGS = {
  enabled: true,
  // 'next_day': clients can only book tomorrow (on Monday they see Tuesday's open times, and so on).
  // 'window': clients can book from noticeHours up to windowDays ahead.
  bookAhead: 'next_day',
  slotMinutes: 45,
  bufferMinutes: 15,
  noticeHours: 12,
  windowDays: 28,
  cancelHours: 24,
  hours: { 1: '10:00-13:00, 14:00-18:00', 2: '10:00-13:00, 14:00-18:00', 3: '10:00-13:00, 14:00-18:00', 4: '10:00-13:00, 14:00-18:00', 5: '10:00-13:00', 6: '', 7: '' },
  kinds: ['phone', 'zoom', 'in_person'],
  zoomLink: '',
  address: '',
};
export const KIND_LABEL = { phone: 'Phone', zoom: 'Zoom', in_person: 'In person' };
export const DAY_NAMES = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };

export function getSettings(db, coachId) {
  const row = db.prepare('SELECT json FROM coach_settings WHERE coach_id=?').get(coachId);
  const saved = row ? JSON.parse(row.json) : {};
  return { ...DEFAULT_SETTINGS, ...saved, hours: { ...DEFAULT_SETTINGS.hours, ...(saved.hours || {}) } };
}

export function saveSettings(db, coachId, settings) {
  db.prepare(`INSERT INTO coach_settings (coach_id, json) VALUES (?,?) ON CONFLICT (coach_id) DO UPDATE SET json=excluded.json`)
    .run(coachId, JSON.stringify(settings));
}

// "10:00-13:00, 2pm-6pm" -> [[600, 780], [840, 1080]] (minutes after midnight). Throws on nonsense.
export function parseRanges(text) {
  const toMin = (t) => {
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(t.trim());
    if (!m) throw new Error(`"${t}" is not a time`);
    let h = Number(m[1]);
    const ap = (m[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    const v = h * 60 + Number(m[2] || 0);
    if (h > 24 || v > 1440) throw new Error(`"${t}" is not a time`);
    return v;
  };
  return String(text || '').split(',').map((s) => s.trim()).filter(Boolean).map((r) => {
    const [a, b] = r.split(/\s*[-–]\s*/);
    if (!b) throw new Error(`"${r}" needs a start and end, like 10:00-13:00`);
    const range = [toMin(a), toMin(b)];
    if (range[1] <= range[0]) throw new Error(`"${r}" ends before it starts`);
    return range;
  });
}

const iso = (dt) => dt.toUTC().toISO();
const overlaps = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

// Every slot from `from` for `days` days, with its state:
//   open | closed (she closed it) | booked | busy (her Google Calendar) ; `past` if inside the notice period.
export async function listSlots(ctx, { from = new Date(), days, admin = false, now = new Date() } = {}) {
  const { db, coach } = ctx;
  const s = getSettings(db, coach.id);
  const zone = coach.timezone;
  let start = DateTime.fromJSDate(from, { zone }).startOf('day');
  let end = start.plus({ days: days ?? s.windowDays });
  const nextDay = !admin && s.bookAhead === 'next_day';
  if (nextDay) {
    // Clients only ever see tomorrow, in her time zone.
    const tomorrow = DateTime.fromJSDate(now, { zone }).startOf('day').plus({ days: 1 });
    if (start < tomorrow) start = tomorrow;
    if (end > tomorrow.plus({ days: 1 })) end = tomorrow.plus({ days: 1 });
    if (end <= start) return [];
  }
  const step = s.slotMinutes + s.bufferMinutes;

  const map = new Map();
  for (let d = start; d < end; d = d.plus({ days: 1 })) {
    let ranges = [];
    try { ranges = parseRanges(s.hours[d.weekday]); } catch { ranges = []; }
    for (const [a, b] of ranges) {
      for (let m = a; m + s.slotMinutes <= b; m += step) {
        const st = d.set({ hour: Math.floor(m / 60), minute: m % 60 });
        map.set(iso(st), { start: iso(st), end: iso(st.plus({ minutes: s.slotMinutes })), regular: true });
      }
    }
  }
  const overrides = db.prepare('SELECT * FROM slot_overrides WHERE coach_id=? AND starts_at>=? AND starts_at<?').all(coach.id, iso(start), iso(end));
  for (const o of overrides) {
    if (o.state === 'open' && !map.has(o.starts_at)) {
      map.set(o.starts_at, { start: o.starts_at, end: iso(DateTime.fromISO(o.starts_at).plus({ minutes: s.slotMinutes })), regular: false });
    }
  }
  const closed = new Set(overrides.filter((o) => o.state === 'closed').map((o) => o.starts_at));
  const bookings = db.prepare(`SELECT * FROM bookings WHERE coach_id=? AND status='booked' AND starts_at>=? AND starts_at<?`).all(coach.id, iso(start.minus({ days: 1 })), iso(end));
  // Admin-booked times outside the regular grid still appear.
  for (const b of bookings) if (!map.has(b.starts_at) && b.starts_at >= iso(start)) map.set(b.starts_at, { start: b.starts_at, end: b.ends_at, regular: false });

  let busy = [];
  try {
    busy = await busyTimes(ctx, iso(start), iso(end));
  } catch (err) {
    console.error('Could not read Google Calendar:', err.message);
  }
  const ownEvents = new Set(bookings.map((b) => `${b.starts_at}|${b.ends_at}`));
  // In next-day mode all of tomorrow is open today, so the notice rule doesn't apply.
  const cutoff = DateTime.fromJSDate(now).plus({ hours: nextDay ? 0 : s.noticeHours }).toUTC().toISO();

  const slots = [...map.values()].sort((a, b) => a.start.localeCompare(b.start)).map((slot) => {
    const booking = bookings.find((b) => b.starts_at === slot.start || overlaps(slot.start, slot.end, b.starts_at, b.ends_at));
    let state = 'open';
    if (booking) state = 'booked';
    else if (closed.has(slot.start)) state = 'closed';
    else if (busy.some((x) => !ownEvents.has(`${new Date(x.start).toISOString()}|${new Date(x.end).toISOString()}`)
      && overlaps(slot.start, slot.end, new Date(x.start).toISOString(), new Date(x.end).toISOString()))) state = 'busy';
    return { ...slot, state, booking, past: slot.start < cutoff };
  });
  return admin ? slots : slots.filter((x) => x.state === 'open' && !x.past);
}

export async function isBookable(ctx, startsAt) {
  const s = getSettings(ctx.db, ctx.coach.id);
  const slots = await listSlots(ctx, { from: new Date(), days: s.bookAhead === 'next_day' ? 2 : s.windowDays + 1 });
  return slots.find((x) => x.start === startsAt) || null;
}

function eventText(ctx, client, kind) {
  return {
    summary: `${KIND_LABEL[kind]} session: ${client.name}`,
    description: [`Client: ${client.name}`, client.phone ? `Phone: ${client.phone}` : '', client.email ? `Email: ${client.email}` : '', `Client code: ${client.code}`,
      `Booked through call billing: ${config.publicUrl}/admin/clients/${client.id}`].filter(Boolean).join('\n'),
  };
}

// Creates a booking. Clients can only take open slots; the coach (byCoach) can book any time.
export async function createBooking(ctx, { clientId, startsAt, kind, byCoach = false }) {
  const { db, coach } = ctx;
  const s = getSettings(db, coach.id);
  const client = getClient(db, clientId);
  if (!client) throw new Error('Client not found.');
  if (!KIND_LABEL[kind] || (!byCoach && !s.kinds.includes(kind))) throw new Error('Please choose a session type.');
  const start = DateTime.fromISO(startsAt, { zone: 'utc' });
  if (!start.isValid) throw new Error('That time is not valid.');
  const startIso = iso(start);
  if (!byCoach && !(await isBookable(ctx, startIso))) throw new Error('Sorry, that time was just taken or is no longer available. Please pick another.');
  const endIso = iso(start.plus({ minutes: s.slotMinutes }));
  let id;
  try {
    id = db.prepare('INSERT INTO bookings (coach_id, client_id, starts_at, ends_at, kind, booked_by) VALUES (?,?,?,?,?,?)')
      .run(coach.id, client.id, startIso, endIso, kind, byCoach ? 'coach' : 'client').lastInsertRowid;
  } catch {
    throw new Error('Sorry, that time was just taken. Please pick another.');
  }
  try {
    const eventId = await addEvent(ctx, { ...eventText(ctx, client, kind), start: startIso, end: endIso });
    if (eventId) db.prepare('UPDATE bookings SET google_event_id=? WHERE id=?').run(eventId, id);
  } catch (err) {
    db.prepare('UPDATE bookings SET google_error=? WHERE id=?').run(err.message, id);
  }
  const booking = getBooking(db, id);
  await trySendEmail(bookingEmail(coach, client, booking, s));
  if (config.email.adminEmail && !byCoach) await trySendEmail(newBookingAdminEmail(coach, client, booking));
  return booking;
}

export function getBooking(db, id) {
  return db.prepare('SELECT * FROM bookings WHERE id=?').get(id) || null;
}

export function canClientCancel(db, coachId, booking, now = new Date()) {
  const s = getSettings(db, coachId);
  return booking.status === 'booked' && new Date(booking.starts_at) - now > s.cancelHours * 3600_000;
}

export async function cancelBooking(ctx, id, { byCoach = false } = {}) {
  const { db, coach } = ctx;
  const b = getBooking(db, id);
  if (!b || b.status !== 'booked') return b;
  if (!byCoach && !canClientCancel(db, coach.id, b)) throw new Error('This session is too soon to cancel online. Please call to cancel.');
  db.prepare(`UPDATE bookings SET status='cancelled', cancelled_at=? WHERE id=?`).run(nowIso(), id);
  try { await removeEvent(ctx, b.google_event_id); } catch (err) { console.error('Could not remove calendar event:', err.message); }
  const client = getClient(db, b.client_id);
  await trySendEmail(bookingCancelledEmail(coach, client, b, byCoach));
  return getBooking(db, id);
}

// Coach clicks a slot on her schedule: open <-> closed.
export function setSlot(ctx, startsAt, state) {
  const { db, coach } = ctx;
  if (state === 'regular') db.prepare('DELETE FROM slot_overrides WHERE coach_id=? AND starts_at=?').run(coach.id, startsAt);
  else db.prepare(`INSERT INTO slot_overrides (coach_id, starts_at, state) VALUES (?,?,?) ON CONFLICT (coach_id, starts_at) DO UPDATE SET state=excluded.state`).run(coach.id, startsAt, state);
}

export function upcomingBookings(db, coachId, clientId = null) {
  const since = new Date(Date.now() - 6 * 3600_000).toISOString();
  return clientId
    ? db.prepare(`SELECT * FROM bookings WHERE coach_id=? AND client_id=? AND status='booked' AND starts_at>=? ORDER BY starts_at`).all(coachId, clientId, since)
    : db.prepare(`SELECT * FROM bookings WHERE coach_id=? AND status='booked' AND starts_at>=? ORDER BY starts_at`).all(coachId, since);
}
