/**
 * Time conventions: store UTC (Firestore Timestamp / ISO-8601 with Z in payloads);
 * display in Africa/Lusaka (CAT, UTC+02:00, no DST).
 */
export const DISPLAY_TIMEZONE = 'Africa/Lusaka';
export const STORAGE_TIMEZONE = 'UTC';

/** Calendar date (YYYY-MM-DD) of an instant in Africa/Lusaka. Used for search keys and daily stats. */
export function lusakaDateKey(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DISPLAY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Human display, e.g. "Fri 11 Dec 2026, 06:30". */
export function formatLusaka(instant: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIMEZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(instant);
}

/** Seat hold duration (brief section 8). */
export const SEAT_HOLD_MINUTES = 10;
/** One-off extension when a payment is initiated close to hold expiry. Absolute cap below. */
export const PAYMENT_HOLD_EXTENSION_MINUTES = 5;
export const SEAT_HOLD_MAX_TOTAL_MINUTES = 15;
/** Location older than this is shown with a stale warning. */
export const LOCATION_STALE_AFTER_SECONDS = 120;
