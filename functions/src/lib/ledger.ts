/**
 * Append-only ledger writers (docs/adr/0007, docs/adr/0020). Every entry is written with
 * `tx.create()`; corrections are reversing entries that point at the entry they reverse
 * (`reversesEntryId`). Call these only after all reads in the transaction.
 *
 * Sign convention (operator-centric, unchanged from ADR 0007):
 *   GROSS_RECEIPT CREDIT   money received from the payer (fare + customer-borne booking fee)
 *   BOOKING_FEE   CREDIT   informational split of GROSS kept by the platform
 *   PLATFORM_COMMISSION DEBIT  platform's cut of the fare
 *   OPERATOR_NET  CREDIT   operator's share of the fare
 *   REFUND        DEBIT    money returned to the payer
 *   reversals: BOOKING_FEE DEBIT, COMMISSION_REVERSAL CREDIT, OPERATOR_NET DEBIT
 */
import {
  allocateProRata,
  calculateCommission,
  Collections,
  LedgerDirection,
  LedgerEntryType,
  type CommissionRuleDoc,
  type LedgerEntryDoc,
  type PaymentMethod,
  type SalesChannel,
} from '@bus-it/shared';
import type { Instant, Tx } from './store.js';

export interface LedgerBase {
  operatorId: string;
  paymentId: string | null;
  bookingId: string | null;
  parcelId: string | null;
  commissionRuleId: string | null;
  channel: SalesChannel | null;
  paymentMethod: PaymentMethod | null;
  businessDate: string;
  occurredAt: Instant;
  createdAt: Instant;
  createdBy: string;
  correlationId: string;
}

export interface EntrySpec {
  entryType: LedgerEntryDoc['entryType'];
  direction: LedgerEntryDoc['direction'];
  amountMinor: number;
  sourceType?: LedgerEntryDoc['sourceType'];
  sourceId?: string;
  reversesEntryId?: string | null;
}

/** Writes one entry; amounts <= 0 are skipped (no zero rows). Returns the id or null. */
export function writeLedgerEntry(
  tx: Tx,
  newId: () => string,
  base: LedgerBase,
  spec: EntrySpec,
): string | null {
  if (spec.amountMinor <= 0) return null;
  const doc: LedgerEntryDoc = {
    id: newId(),
    entryType: spec.entryType,
    direction: spec.direction,
    amountMinor: spec.amountMinor,
    currency: 'ZMW',
    sourceType: spec.sourceType ?? 'PAYMENT',
    sourceId: spec.sourceId ?? base.paymentId ?? base.bookingId ?? base.parcelId ?? '',
    reversesEntryId: spec.reversesEntryId ?? null,
    ...base,
  };
  tx.create(Collections.LEDGER_ENTRIES, doc.id, doc as unknown as Record<string, unknown>);
  return doc.id;
}

export type CommissionKind = 'TICKET' | 'PARCEL';

/** Commission on the fare (tickets) or charge (parcels) under a frozen rule; none without a rule. */
export function commissionFor(
  rule: CommissionRuleDoc | null,
  kind: CommissionKind,
  baseMinor: number,
): { commissionMinor: number; operatorNetMinor: number } {
  if (!rule) return { commissionMinor: 0, operatorNetMinor: baseMinor };
  const r =
    kind === 'TICKET'
      ? calculateCommission({
          grossMinor: baseMinor,
          percentBp: rule.ticketPercentBp,
          exempt: rule.exempt,
        })
      : calculateCommission({
          grossMinor: baseMinor,
          percentBp: rule.parcelPercentBp,
          fixedFeeMinor: rule.parcelFixedFeeMinor,
          exempt: rule.exempt,
        });
  return { commissionMinor: r.commissionMinor, operatorNetMinor: r.operatorNetMinor };
}

/** GROSS_RECEIPT for money that has arrived (written once per payment, when it arrives). */
export function writeGrossReceipt(
  tx: Tx,
  newId: () => string,
  base: LedgerBase,
  amountMinor: number,
): void {
  writeLedgerEntry(tx, newId, base, {
    entryType: LedgerEntryType.GROSS_RECEIPT,
    direction: LedgerDirection.CREDIT,
    amountMinor,
  });
}

/**
 * Revenue split of a confirmed sale: BOOKING_FEE, PLATFORM_COMMISSION and OPERATOR_NET.
 * OPERATOR_NET is written even without a rule, so operator payables never depend on a rule
 * being configured (H7).
 */
export function writeSaleSplit(
  tx: Tx,
  newId: () => string,
  base: LedgerBase,
  input: {
    bookingFeeMinor: number;
    commissionBaseMinor: number;
    rule: CommissionRuleDoc | null;
    kind: CommissionKind;
  },
): void {
  writeLedgerEntry(tx, newId, base, {
    entryType: LedgerEntryType.BOOKING_FEE,
    direction: LedgerDirection.CREDIT,
    amountMinor: input.bookingFeeMinor,
  });
  const c = commissionFor(input.rule, input.kind, input.commissionBaseMinor);
  writeLedgerEntry(tx, newId, base, {
    entryType: LedgerEntryType.PLATFORM_COMMISSION,
    direction: LedgerDirection.DEBIT,
    amountMinor: c.commissionMinor,
  });
  writeLedgerEntry(tx, newId, base, {
    entryType: LedgerEntryType.OPERATOR_NET,
    direction: LedgerDirection.CREDIT,
    amountMinor: c.operatorNetMinor,
  });
}

const original = (
  entries: readonly LedgerEntryDoc[],
  type: LedgerEntryDoc['entryType'],
  direction: LedgerEntryDoc['direction'],
): LedgerEntryDoc | undefined =>
  entries.find((e) => e.entryType === type && e.direction === direction && !e.reversesEntryId);

/**
 * Refund entries: one REFUND debit plus pro-rata reversals of the fee, commission and operator
 * net that the payment originally produced (docs/adr/0020 policy REFUND_REVERSES_SPLIT_PRO_RATA).
 *
 * Reversals are computed on the CUMULATIVE refunded amount (allocate(before+R) - allocate(before))
 * so a series of partial refunds reverses each component exactly once in total, with no rounding
 * drift. A component the payment never had (e.g. no commission rule) is simply not reversed.
 */
export function writeRefundLedger(
  tx: Tx,
  newId: () => string,
  base: LedgerBase,
  input: {
    refundId: string;
    refundMinor: number;
    /** refundedMinor of the payment BEFORE this refund. */
    priorRefundedMinor: number;
    /** All ledger entries of the payment (read in the same transaction). */
    paymentEntries: readonly LedgerEntryDoc[];
    /** Received amount, used when no GROSS_RECEIPT exists (legacy rows). */
    receivedMinor: number;
    /** Policy REFUND_REVERSES_SPLIT_PRO_RATA; false = REFUND debit only. */
    reverseSplit: boolean;
  },
): void {
  const src = { sourceType: 'REFUND' as const, sourceId: input.refundId };
  writeLedgerEntry(tx, newId, base, {
    ...src,
    entryType: LedgerEntryType.REFUND,
    direction: LedgerDirection.DEBIT,
    amountMinor: input.refundMinor,
  });
  if (!input.reverseSplit) return;

  const gross =
    original(input.paymentEntries, LedgerEntryType.GROSS_RECEIPT, LedgerDirection.CREDIT)
      ?.amountMinor ?? input.receivedMinor;
  const fee = original(input.paymentEntries, LedgerEntryType.BOOKING_FEE, LedgerDirection.CREDIT);
  const commission = original(
    input.paymentEntries,
    LedgerEntryType.PLATFORM_COMMISSION,
    LedgerDirection.DEBIT,
  );
  const net = original(input.paymentEntries, LedgerEntryType.OPERATOR_NET, LedgerDirection.CREDIT);
  const f = fee?.amountMinor ?? 0;
  const c = commission?.amountMinor ?? 0;
  const n = net?.amountMinor ?? 0;
  const rest = Math.max(0, gross - f - c - n);
  const weights = [f, c, n, rest];
  if (weights.every((w) => w === 0)) return;

  const after = Math.min(gross, input.priorRefundedMinor + input.refundMinor);
  const before = Math.min(gross, input.priorRefundedMinor);
  const cumAfter = allocateProRata(after, weights);
  const cumBefore = allocateProRata(before, weights);
  const delta = (i: number): number => (cumAfter[i] ?? 0) - (cumBefore[i] ?? 0);

  const reverse = (
    entry: LedgerEntryDoc | undefined,
    d: number,
    type: LedgerEntryDoc['entryType'],
    reversalDirection: LedgerEntryDoc['direction'],
  ): void => {
    if (!entry || d === 0) return;
    // Largest-remainder allocation is not monotonic, so a cumulative step can be -1 ngwee;
    // that is written as a correction in the opposite direction.
    const direction =
      d > 0
        ? reversalDirection
        : reversalDirection === LedgerDirection.CREDIT
          ? LedgerDirection.DEBIT
          : LedgerDirection.CREDIT;
    writeLedgerEntry(tx, newId, base, {
      ...src,
      entryType: type,
      direction,
      amountMinor: Math.abs(d),
      reversesEntryId: entry.id,
    });
  };
  reverse(fee, delta(0), LedgerEntryType.BOOKING_FEE, LedgerDirection.DEBIT);
  reverse(commission, delta(1), LedgerEntryType.COMMISSION_REVERSAL, LedgerDirection.CREDIT);
  reverse(net, delta(2), LedgerEntryType.OPERATOR_NET, LedgerDirection.DEBIT);
}
