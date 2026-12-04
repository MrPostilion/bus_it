/**
 * Africa/Lusaka (CAT, UTC+02:00, no DST) helpers for form inputs. Instants are sent as ISO-8601
 * with an offset; the UI only ever shows Lusaka wall-clock time.
 */
import { DISPLAY_TIMEZONE, lusakaDateKey } from '@bus-it/shared';

/** "2026-12-11" + "06:30" -> "2026-12-11T06:30:00+02:00". */
export function combineLusakaDateTime(date: string, time: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid date: ${date}`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`Invalid time: ${time}`);
  return `${date}T${time}:00+02:00`;
}

/** Value for `<input type="date">` in Lusaka time. */
export function lusakaDateInput(instant: Date): string {
  return lusakaDateKey(instant);
}

/** Value for `<input type="time">` in Lusaka time, e.g. "06:30". */
export function lusakaTimeInput(instant: Date): string {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(instant);
  const get = (t: string) => fmt.find((p) => p.type === t)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${hour}:${get('minute')}`;
}

/** Today's Lusaka calendar date (YYYY-MM-DD). */
export function lusakaToday(now: Date = new Date()): string {
  return lusakaDateKey(now);
}
