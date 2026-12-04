/**
 * Africa/Lusaka (CAT, UTC+02:00, no DST) <-> form input helpers. Instants are stored and sent as
 * ISO-8601 with an offset; the UI only ever shows Lusaka wall-clock time.
 */
import { DISPLAY_TIMEZONE, lusakaDateKey } from '@bus-it/shared';

/** "2026-12-11" + "06:30" -> "2026-12-11T06:30:00+02:00" (a valid isoDateTime with offset). */
export function combineLusakaDateTime(date: string, time: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid date: ${date}`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`Invalid time: ${time}`);
  return `${date}T${time}:00+02:00`;
}

function parts(instant: Date): Record<string, string> {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(instant);
  return Object.fromEntries(fmt.map((p) => [p.type, p.value]));
}

/** Value for `<input type="date">` in Lusaka time. */
export function lusakaDateInput(instant: Date): string {
  return lusakaDateKey(instant);
}

/** Value for `<input type="time">` in Lusaka time, e.g. "06:30". */
export function lusakaTimeInput(instant: Date): string {
  const p = parts(instant);
  const hour = p.hour === '24' ? '00' : (p.hour ?? '00');
  return `${hour}:${p.minute ?? '00'}`;
}

/** Today's Lusaka calendar date (YYYY-MM-DD). */
export function lusakaToday(now: Date = new Date()): string {
  return lusakaDateKey(now);
}

/** Adds whole days to a YYYY-MM-DD date string without timezone drift. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Invalid date: ${date}`);
  const base = new Date(Date.UTC(y, m - 1, d));
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** Inclusive list of `count` dates starting at `start` (max 31, matching bulkCreateTripsInput). */
export function dateRange(start: string, count: number): string[] {
  const n = Math.min(31, Math.max(1, Math.trunc(count) || 1));
  return Array.from({ length: n }, (_, i) => addDays(start, i));
}
