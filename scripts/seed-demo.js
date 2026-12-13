// Fills a database with made-up clients, calls and charges so the app can be previewed.
// Usage: DATA_DIR=./demo-data node scripts/seed-demo.js   (then start the app with the same DATA_DIR)
import path from 'node:path';
import fs from 'node:fs';
import { DateTime } from 'luxon';
import { config } from '../src/config.js';
import { openDb, ensureCoach, upsertClient } from '../src/db.js';
import { createCharge, attemptCharge } from '../src/billing.js';
import { lastFinishedWeek } from '../src/time.js';
import { roundMinutes } from '../src/pricing.js';
import { getSettings, saveSettings } from '../src/booking.js';

const file = path.join(config.dataDir, 'billing.db');
fs.rmSync(file, { force: true });
const db = openDb(file);
const coach = ensureCoach(db, { ...config.coach, forwardPhone: '+12125550100', businessNumber: '+12125550199' });
const tz = coach.timezone;

const people = [
  ['Jane Cooper', 'jane.cooper@example.com', '+12125550111', 'visa', '4242'],
  ['Marcus Bell', 'marcus.bell@example.com', '+13105550122', 'mastercard', '5555'],
  ['Priya Shah', 'priya.shah@example.com', '+17185550133', 'amex', '0005'],
  ['Daniel Ortiz', 'daniel.ortiz@example.com', '+16465550144', 'visa', '0341'],
  ['Leah Kaplan', 'leah.kaplan@example.com', '+19175550155', null, null],
];
const clients = people.map(([name, email, phone, brand, last4]) => {
  const c = upsertClient(db, coach.id, { name, email, phone });
  if (last4) db.prepare(`UPDATE clients SET stripe_customer_id=?, stripe_payment_method_id=?, card_brand=?, card_last4=? WHERE id=?`)
    .run(`cus_demo${c.id}`, last4 === '0341' ? 'pm_declines' : `pm_demo${c.id}`, brand, last4, c.id);
  return { ...c, card_last4: last4 };
});

const thisMonday = DateTime.now().setZone(tz).startOf('week');
let n = 0;
function call(client, weekOffset, day, hour, minute, seconds, opts = {}) {
  const start = thisMonday.plus({ weeks: weekOffset, days: day }).set({ hour, minute });
  if (start > DateTime.now()) return;
  const iso = start.toUTC().toISO();
  db.prepare(`INSERT INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, accepted_at, started_at, ended_at, duration_seconds, billable_minutes, voicemail_url)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(coach.id, client?.id ?? null, `CAdemo${++n}`, opts.dir || 'inbound', client?.phone ?? opts.phone,
    opts.status || 'completed', iso, iso, start.plus({ seconds }).toUTC().toISO(), seconds, opts.status ? 0 : roundMinutes(seconds), opts.vm || null);
}
const session = (client, weekOffset, day, hour, kind, minutes) =>
  db.prepare('INSERT INTO sessions (coach_id, client_id, kind, occurred_at, minutes) VALUES (?,?,?,?,?)')
    .run(coach.id, client.id, kind, thisMonday.plus({ weeks: weekOffset, days: day }).set({ hour }).toUTC().toISO(), minutes);

const [jane, marcus, priya, daniel, leah] = clients;
// Two weeks ago
call(jane, -2, 0, 10, 0, 2712); call(marcus, -2, 1, 14, 30, 2655); call(priya, -2, 3, 11, 0, 1803, { dir: 'outbound' });
session(jane, -2, 4, 13, 'in_person', 60);
// Last week
call(jane, -1, 0, 10, 0, 2689); call(marcus, -1, 2, 15, 0, 2734); call(daniel, -1, 2, 18, 0, 2101);
call(priya, -1, 3, 9, 30, 1488); session(priya, -1, 4, 12, 'zoom', 45); call(leah, -1, 4, 16, 0, 1250, { dir: 'outbound' });
call(jane, -1, 1, 20, 0, 22, { status: 'voicemail', vm: 'https://api.twilio.com/demo' });
// This week (billed next Monday)
call(jane, 0, 0, 10, 0, 2702); call(marcus, 0, 1, 14, 0, 1955); call(null, 0, 1, 17, 15, 1312, { phone: '+15165550166' });
call(priya, 0, 2, 11, 0, 2580, { dir: 'outbound' }); session(marcus, 0, 2, 13, 'in_person', 50);

db.prepare(`INSERT INTO messages (coach_id, to_phone, kind, body, status, twilio_sid, created_at) VALUES (?,?,?,?,?,?,?)`)
  .run(coach.id, '+15165550166', 'signup_link', 'demo', 'sent', 'SMdemo', thisMonday.plus({ days: 1, hours: 18 }).toUTC().toISO());

// Bookings: a few this week and next, one closed slot, one extra slot.
saveSettings(db, coach.id, { ...getSettings(db, coach.id), zoomLink: 'https://zoom.us/j/0000000000', address: '120 Example Ave, Suite 4, New York, NY' });
const bk = (client, weekOffset, day, hour, kind, by = 'client') => {
  const s = thisMonday.plus({ weeks: weekOffset, days: day }).set({ hour });
  db.prepare(`INSERT INTO bookings (coach_id, client_id, starts_at, ends_at, kind, booked_by, google_event_id) VALUES (?,?,?,?,?,?,?)`)
    .run(coach.id, client.id, s.toUTC().toISO(), s.plus({ minutes: 45 }).toUTC().toISO(), kind, by, 'demo');
};
const today = DateTime.now().setZone(tz);
const dayIdx = today.weekday - 1;
bk(jane, 0, Math.min(dayIdx + 1, 4), 10, 'phone'); bk(marcus, 0, Math.min(dayIdx + 1, 4), 14, 'zoom', 'coach');
bk(priya, 1, 0, 11, 'phone'); bk(jane, 1, 1, 15, 'in_person'); bk(daniel, 1, 2, 16, 'phone'); bk(marcus, 1, 3, 10, 'zoom');
bk(priya, 0, Math.max(dayIdx - 1, 0), 12, 'in_person');
db.prepare(`INSERT INTO slot_overrides (coach_id, starts_at, state) VALUES (?,?, 'closed'), (?,?, 'closed'), (?,?, 'open')`)
  .run(coach.id, thisMonday.plus({ weeks: 1, days: 1 }).set({ hour: 10 }).toUTC().toISO(), coach.id, thisMonday.plus({ weeks: 1, days: 1 }).set({ hour: 11 }).toUTC().toISO(),
    coach.id, thisMonday.plus({ weeks: 1, days: 2 }).set({ hour: 19 }).toUTC().toISO());

// Pretend Stripe: every card works except Daniel's.
const stripe = {
  paymentIntents: {
    create: async (a) => {
      if (a.payment_method === 'pm_declines') { const e = new Error('Your card was declined.'); e.payment_intent = { id: 'pi_demo_declined' }; throw e; }
      return { id: `pi_demo_${a.metadata.charge_id}`, status: 'succeeded' };
    },
  },
};
const ctx = { db, coach, stripe };
for (const [offset] of [[-1], [0]]) {
  const period = lastFinishedWeek(tz, thisMonday.plus({ weeks: offset, hours: 9 }).toJSDate());
  db.prepare('INSERT OR IGNORE INTO billing_runs (coach_id, period_start, period_end, ran_at) VALUES (?,?,?,?)').run(coach.id, period.start, period.end, thisMonday.plus({ weeks: offset, hours: 8 }).toUTC().toISO());
  for (const c of clients) {
    const id = createCharge(db, coach, c.id, period);
    if (id) await attemptCharge(ctx, id);
  }
}
db.prepare(`UPDATE charges SET created_at = period_end, updated_at = period_end`).run();
console.log('Demo data ready in', file);
