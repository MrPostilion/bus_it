/**
 * Money-path policy defaults (docs/adr/0020). Each one is a conservative placeholder for an open
 * product decision (docs/reviews/PAYMENT_REVIEW.md §6). Change the constant, its ADR entry and
 * the tests together; never change behaviour silently.
 */

/**
 * Q2: a payment that backs a booking's live tickets can only be refunded after the booking is
 * cancelled (tickets void, seats released). Payments that do not back live tickets (duplicates,
 * late payments after cancel/expiry, exceptions) are refundable directly.
 */
export const REFUND_REQUIRES_CANCELLED_BOOKING = true;

/**
 * Q2: a refund reverses the booking fee, platform commission and operator net pro rata to the
 * amount refunded (cumulatively, see lib/ledger.ts). false writes only the REFUND debit, so the
 * platform keeps its commission and fee and the operator bears the whole refund.
 *
 * Q4 (no constant: not configurable): late / duplicate / mismatched payments are recorded and held
 * as an OPEN payment exception for a human decision; never auto-refunded, never auto-confirmed.
 */
export const REFUND_REVERSES_SPLIT_PRO_RATA = true;

/**
 * A provider refund call that did not return (crash, timeout) leaves the refund APPROVED with
 * the amount still reserved. A repeat approval may retry the provider call after this window,
 * reusing the refund id as the provider idempotency key.
 */
export const REFUND_RETRY_AFTER_MS = 2 * 60_000;

/**
 * An INITIATED payment is charged at most once per window; a retry inside it returns the current
 * status without a second USSD/STK prompt. The payment reference is the provider idempotency key.
 */
export const CHARGE_RETRY_AFTER_MS = 60_000;

/** Q7: parcel charges are entered by the agent and must be at least this many ngwee. */
export const PARCEL_MIN_CHARGE_MINOR = 1;

/**
 * Q6: a settlement period must end before today (Africa/Lusaka) and may not overlap another
 * ISSUED or CONFIRMED statement of the same operator. Refunds dated after a closed period are
 * deducted from the next statement (they carry their own businessDate).
 */
export const SETTLEMENT_REJECT_OPEN_PERIODS = true;
export const SETTLEMENT_REJECT_OVERLAPS = true;
