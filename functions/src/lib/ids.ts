/**
 * Human-facing references. Random (not sequential) to avoid hot counters and enumeration;
 * uniqueness enforced by uniqueKeys docs created in the owning transaction (retry on clash).
 * Crockford base32 without I, L, O, U to avoid misreads over the phone.
 */
import { randomInt, randomUUID } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET.charAt(randomInt(ALPHABET.length));
  return out;
}

/** e.g. BK7Q3XM2 (booking reference, quoted in SMS). */
export const newBookingReference = (): string => `BK${randomCode(6)}`;
/** e.g. TK9F2KD8WQ */
export const newTicketNumber = (): string => `TK${randomCode(8)}`;
/** e.g. PC-4HM8ZQ2T7V (parcel tracking number) */
export const newTrackingNumber = (): string => `PC-${randomCode(10)}`;
/** e.g. PAY-<26 chars>; sent to providers as our merchant reference. */
export const newPaymentReference = (): string => `PAY${randomCode(16)}`;
export const newId = (): string => randomUUID().replace(/-/g, '');
