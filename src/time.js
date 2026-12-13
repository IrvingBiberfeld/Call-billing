import { DateTime } from 'luxon';

// The billing week runs Monday 00:00 to the next Monday 00:00 in the coach's time zone.
// Returns the most recently *finished* week as of `now`, plus when billing for it is due.
export function lastFinishedWeek(timezone, now = new Date(), billingHour = 8) {
  const local = DateTime.fromJSDate(now, { zone: timezone });
  const thisMonday = local.startOf('week'); // luxon weeks start on Monday
  const start = thisMonday.minus({ weeks: 1 });
  return {
    start: start.toUTC().toISO(),
    end: thisMonday.toUTC().toISO(),
    dueAt: thisMonday.set({ hour: billingHour }).toUTC().toISO(),
    label: `${start.toFormat('LLL d')} – ${thisMonday.minus({ days: 1 }).toFormat('LLL d, yyyy')}`,
  };
}

export function localDate(iso, timezone) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toISODate();
}

export function fmtDateTime(iso, timezone) {
  if (!iso) return '';
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toFormat('EEE LLL d, h:mm a');
}

export function fmtDate(iso, timezone) {
  if (!iso) return '';
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toFormat('LLL d, yyyy');
}

// "2026-12-10" + "14:30" in the coach's zone -> UTC ISO
export function localToUtc(date, time, timezone) {
  const dt = DateTime.fromISO(`${date}T${time || '12:00'}`, { zone: timezone });
  return dt.isValid ? dt.toUTC().toISO() : null;
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

// "Tue, Dec 15 at 10:00 AM EST"
export function fmtSlot(iso, timezone) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toFormat("EEE, LLL d 'at' h:mm a ZZZZ");
}

export function fmtTime(iso, timezone) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toFormat('h:mm a');
}

export function dayKey(iso, timezone) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(timezone).toISODate();
}

export function fmtDay(isoDate) {
  return DateTime.fromISO(isoDate).toFormat('EEEE, LLL d');
}

export function zoneName(timezone) {
  return DateTime.now().setZone(timezone).toFormat('ZZZZZ');
}
