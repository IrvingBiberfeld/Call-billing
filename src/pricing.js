import { localDate } from './time.js';

// Rounded to the nearest minute (2:29 -> 2 min, 2:30 -> 3 min).
export function roundMinutes(seconds) {
  return Math.round(Math.max(0, seconds || 0) / 60);
}

export const RATE_KIND = { phone: 'phone', call: 'phone', in_person: 'in_person', zoom: 'in_person' };

// The rate in force on the local date the item happened.
export function rateFor(db, coach, kind, occurredAtIso) {
  const day = localDate(occurredAtIso, coach.timezone);
  return db.prepare(
    `SELECT * FROM rates WHERE coach_id = ? AND kind = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1`
  ).get(coach.id, RATE_KIND[kind], day) || null;
}

export function priceMinutes(rate, minutes) {
  if (!rate) return 0;
  return Math.round((minutes * rate.cents_per_block) / rate.block_minutes);
}

export function money(cents) {
  return `$${((cents || 0) / 100).toFixed(2)}`;
}

export function describeRate(rate) {
  return `${money(rate.cents_per_block)} per ${rate.block_minutes} min`;
}
