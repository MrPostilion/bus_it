/**
 * Payments module service (Week 3): provider charges, status reconciliation, refunds and
 * payment exceptions. Money-path decisions are recorded in docs/adr/0020.
 *
 * Invariants:
 *  - The amount always comes from the booking/parcel, never from the client.
 *  - A payment is only ever marked SUCCESSFUL from a verified provider result (webhook,
 *    server-to-server status query, or the dev-only mock driver) whose amount and currency
 *    match, or as an OPEN payment exception when they do not. Never from a client claim.
 *  - A verified success is NEVER dropped: late (after EXPIRED/FAILED), duplicate, cancelled or
 *    mismatched payments are recorded (GROSS_RECEIPT when the amount is known) and flagged as
 *    an OPEN exception, to be resolved by a refund or a rebook.
 *  - Confirming a booking, marking seats BOOKED, issuing tickets and writing the ledger all
 *    happen in the same transaction as the payment status change; all reads come first.
 *  - Refunds reserve their amount on the payment (`refundReservedMinor`) in a transaction before
 *    the provider is called, so `refundedMinor + refundReservedMinor <= received` always holds.
 *  - Tenant: callers only see their own operator's payments (NOT_FOUND otherwise); platform
 *    staff act cross-tenant and are audited with `crossTenant: true`.
 */
import type {
  decideRefundInput,
  getPaymentStatusInput,
  initiatePaymentInput,
  mockCompletePaymentInput,
  payCashRefundInput,
  requestRefundInput,
  resolvePaymentExceptionInput,
} from '@bus-it/shared';
import {
  addMinor,
  AppErrorCode,
  assertTransition,
  BOOKABLE_TRIP_STATUSES,
  BOOKING_TRANSITIONS,
  BookingStatus,
  canBookingTransition,
  canParcelTransition,
  canTicketTransition,
  Collections,
  lusakaDateKey,
  OutboxEventType,
  PAYMENT_TRANSITIONS,
  ParcelPaymentStatus,
  ParcelStatus,
  PaymentExceptionReason,
  PaymentExceptionStatus,
  PaymentMethod,
  PaymentProviderId,
  PaymentPurpose,
  PaymentStatus,
  Permission,
  REFUND_TRANSITIONS,
  RefundStatus,
  SalesChannel,
  SEAT_HOLD_MAX_TOTAL_MINUTES,
  SeatStatus,
  subtractMinor,
  TicketStatus,
  UniqueKeyKind,
  type BookingDoc,
  type CashierShiftDoc,
  type CommissionRuleDoc,
  type LedgerEntryDoc,
  type OperatorDoc,
  type ParcelDoc,
  type PaymentDoc,
  type RefundDoc,
  type TicketDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import type { AuthContext } from '../../lib/auth-context.js';
import { requireTenant, resolveTenant } from '../../lib/auth-context.js';
import { assertNotProduction } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';
import { newPaymentReference, newTicketNumber } from '../../lib/ids.js';
import {
  writeGrossReceipt,
  writeRefundLedger,
  writeSaleSplit,
  type LedgerBase,
} from '../../lib/ledger.js';
import { writeOutbox } from '../../lib/outbox.js';
import { parcelEventsPath, tripSeatsPath } from '../../lib/paths.js';
import { buildTicket } from '../ticketing/service.js';
import { isSeatAvailable } from '../inventory/service.js';
import {
  assertUniquesFree,
  audit,
  createUniques,
  notFound,
  nowOf,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import { instant, type Instant, type Tx } from '../../lib/store.js';
import {
  CHARGE_RETRY_AFTER_MS,
  REFUND_REQUIRES_CANCELLED_BOOKING,
  REFUND_RETRY_AFTER_MS,
  REFUND_REVERSES_SPLIT_PRO_RATA,
} from './policy.js';
import { providerFor, type RefundResult } from './providers.js';
import { resolveCommissionRule } from './service.js';

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Local audit adapter: keeps call sites terse while matching the shared AuditInput shape. */
function auditEvent(
  tx: Tx,
  ctx: ServiceCtx,
  input: {
    action: string;
    targetCollection: string;
    targetId: string;
    operatorId: string | null;
    summary: string;
    crossTenant?: boolean;
  },
): void {
  audit(tx, ctx, {
    action: input.action,
    resourceType: input.targetCollection,
    resourceId: input.targetId,
    operatorId: input.operatorId,
    crossTenant: input.crossTenant ?? false,
    reason: input.summary,
  });
}
const MINUTE_MS = 60_000;
/** Query the provider server-to-server once a payment has been PENDING this long. */
const STATUS_QUERY_AFTER_MS = 30_000;

type InitiatePaymentInput = z.infer<typeof initiatePaymentInput>;
type GetPaymentStatusInput = z.infer<typeof getPaymentStatusInput>;
type RequestRefundInput = z.infer<typeof requestRefundInput>;
type DecideRefundInput = z.infer<typeof decideRefundInput>;
type ResolvePaymentExceptionInput = z.infer<typeof resolvePaymentExceptionInput>;
type MockCompletePaymentInput = z.infer<typeof mockCompletePaymentInput>;
type PayCashRefundInput = z.infer<typeof payCashRefundInput>;

export interface PaymentStatusView {
  paymentId: string;
  paymentReference: string;
  status: PaymentDoc['status'];
  amountMinor: number;
  currency: 'ZMW';
  instruction: string | null;
  bookingId: string | null;
  parcelId: string | null;
}

const view = (p: PaymentDoc, instruction: string | null = null): PaymentStatusView => ({
  paymentId: p.id,
  paymentReference: p.paymentReference,
  status: p.status,
  amountMinor: p.amountMinor,
  currency: 'ZMW',
  instruction,
  bookingId: p.bookingId,
  parcelId: p.parcelId,
});

const paymentRefUnique = (
  reference: string,
  paymentId: string,
  operatorId: string,
): UniqueSpec => ({
  kind: UniqueKeyKind.PAYMENT_REFERENCE,
  scope: 'global',
  value: reference,
  ownerCollection: Collections.PAYMENTS,
  ownerId: paymentId,
  operatorId,
  conflict: AppErrorCode.ALREADY_EXISTS,
  label: 'Payment reference',
});

const LIVE_PAYMENT_STATUSES: readonly PaymentDoc['status'][] = [
  PaymentStatus.INITIATED,
  PaymentStatus.PENDING,
];

/** Money actually received for a payment (refund cap). */
export function receivedOf(p: PaymentDoc): number {
  if (typeof p.receivedAmountMinor === 'number') return p.receivedAmountMinor;
  return p.status === PaymentStatus.SUCCESSFUL || p.status === PaymentStatus.REFUNDED
    ? p.amountMinor
    : 0;
}
const reservedOf = (p: PaymentDoc): number => p.refundReservedMinor ?? 0;

// ---------------------------------------------------------------- tenancy

/**
 * H1: a tenant-owned payment document is visible to platform staff (cross-tenant, audited) and
 * to staff of the same operator. Everyone else gets NOT_FOUND (no existence oracle). An
 * operator caller naming another tenant in `targetOperatorId` gets TENANT_MISMATCH.
 */
export function assertPaymentTenant(
  actor: AuthContext,
  docOperatorId: string,
  targetOperatorId?: string | null,
): { crossTenant: boolean } {
  if (actor.isPlatform) {
    if (targetOperatorId && targetOperatorId !== docOperatorId) throw notFound('Payment');
    return { crossTenant: true };
  }
  resolveTenant(actor, targetOperatorId);
  if (actor.operatorId === null || actor.operatorId !== docOperatorId) throw notFound('Payment');
  return { crossTenant: false };
}

// ---------------------------------------------------------------- ledger base

function ledgerBase(
  ctx: ServiceCtx,
  now: Instant,
  payment: PaymentDoc,
  commissionRuleId: string | null,
): LedgerBase {
  return {
    operatorId: payment.operatorId,
    paymentId: payment.id,
    bookingId: payment.bookingId,
    parcelId: payment.parcelId,
    commissionRuleId,
    channel: payment.channel,
    paymentMethod: payment.method,
    businessDate: lusakaDateKey(now.toDate()),
    occurredAt: now,
    createdAt: now,
    createdBy: ctx.actor.uid,
    correlationId: ctx.audit.correlationId,
  };
}

// ---------------------------------------------------------------- booking confirmation writes

/**
 * Issues tickets, books the seats, confirms the booking and writes the revenue split (fee,
 * commission, operator net). Writes only: the caller has already read the booking, trip, seats
 * and rule. Shared by payment confirmation and exception rebooking (H9). GROSS_RECEIPT is
 * written separately, when the money arrives.
 */
function confirmBookingWrites(
  tx: Tx,
  deps: Deps,
  ctx: ServiceCtx,
  input: {
    booking: BookingDoc;
    trip: TripDoc;
    seats: readonly TripSeatDoc[];
    payment: PaymentDoc;
    rule: CommissionRuleDoc | null;
    now: Instant;
  },
): string[] {
  const { booking, trip, payment, rule, now } = input;
  assertTransition('booking', BOOKING_TRANSITIONS, booking.status, BookingStatus.CONFIRMED);
  const ticketIds: string[] = [];
  for (const [i, passenger] of booking.passengers.entries()) {
    const seat = input.seats[i];
    if (!seat) throw notFound('Seat');
    const ticketId = deps.newId();
    ticketIds.push(ticketId);
    const ticket = buildTicket({
      id: ticketId,
      ticketNumber: newTicketNumber(),
      booking,
      trip,
      passengerName: passenger.fullName,
      seatLabel: passenger.seatLabel,
      amountPaidMinor: booking.totalMinor,
      issuedAt: now,
      actorUid: ctx.actor.uid,
    });
    tx.create(Collections.TICKETS, ticketId, asDoc(ticket));
    tx.set(
      tripSeatsPath(booking.tripId),
      seat.seatLabel,
      asDoc({
        ...seat,
        status: SeatStatus.BOOKED,
        bookingId: booking.id,
        ticketId,
        holdId: null,
        holdExpiresAt: null,
        version: seat.version + 1,
        updatedAt: now,
      }),
    );
  }
  tx.set(
    Collections.BOOKINGS,
    booking.id,
    asDoc({
      ...booking,
      status: BookingStatus.CONFIRMED,
      paymentId: payment.id,
      ticketIds,
      confirmedAt: now,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    }),
  );
  writeSaleSplit(tx, deps.newId, ledgerBase(ctx, now, payment, booking.commissionRuleId), {
    bookingFeeMinor: booking.bookingFeeMinor,
    commissionBaseMinor: booking.subtotalMinor,
    rule,
    kind: 'TICKET',
  });
  writeOutbox(tx, now, deps.newId(), {
    type: OutboxEventType.BOOKING_CONFIRMED,
    operatorId: booking.operatorId,
    aggregateType: 'booking',
    aggregateId: booking.id,
    payload: { bookingId: booking.id, ticketIds },
    correlationId: ctx.audit.correlationId,
  });
  return ticketIds;
}

/** Seat docs (in passenger order) still belong to this booking's hold or booking. */
const seatsAreOurs = (booking: BookingDoc, seats: readonly (TripSeatDoc | null)[]): boolean =>
  seats.every(
    (s) =>
      s !== null &&
      ((s.status === SeatStatus.HELD && s.holdId === booking.holdId) ||
        (s.status === SeatStatus.BOOKED && s.bookingId === booking.id)),
  );

// ---------------------------------------------------------------- confirmation

export interface VerifiedOutcome {
  status: 'SUCCESSFUL' | 'FAILED';
  providerTransactionId: string | null;
  failureReason: string | null;
  via: 'WEBHOOK' | 'STATUS_QUERY';
  /** Amount the provider reports, integer ngwee; null = not reported (success unverified). */
  amountMinor: number | null;
  /** Currency the provider reports; null = not reported (success unverified). */
  currency: string | null;
}

/**
 * Applies a verified provider outcome. Shared by the webhook processor, the status query, the
 * reconciliation job and the dev-only mock driver so all of them take exactly the same path.
 *
 * Idempotent: a payment already SUCCESSFUL/REFUNDED is returned unchanged, and a repeated
 * unverifiable success does not re-raise the same exception.
 */
export async function applyVerifiedPaymentResult(
  deps: Deps,
  ctx: ServiceCtx,
  paymentId: string,
  outcome: VerifiedOutcome,
): Promise<PaymentDoc> {
  return deps.store.runTransaction(async (tx) => {
    // ------------------------------------------------------------ reads (all of them first)
    const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, paymentId);
    if (!payment) throw notFound('Payment');
    const now = nowOf(deps);

    if (
      payment.status === PaymentStatus.SUCCESSFUL ||
      payment.status === PaymentStatus.REFUNDED ||
      payment.status === PaymentStatus.REFUND_PENDING
    ) {
      return payment;
    }

    if (outcome.status === 'FAILED') {
      // Only a live payment can fail; a FAILED report never downgrades anything else.
      if (!LIVE_PAYMENT_STATUSES.includes(payment.status)) return payment;
      assertTransition('payment', PAYMENT_TRANSITIONS, payment.status, PaymentStatus.FAILED);
      const failed: PaymentDoc = {
        ...payment,
        status: PaymentStatus.FAILED,
        providerTransactionId: outcome.providerTransactionId ?? payment.providerTransactionId,
        failureReason: outcome.failureReason,
        updatedAt: now,
      };
      tx.set(Collections.PAYMENTS, payment.id, asDoc(failed));
      auditEvent(tx, ctx, {
        action: 'payment.failed',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Payment ${payment.paymentReference} failed`,
      });
      return failed;
    }

    // H5: verify currency and amount before anything is confirmed.
    const amount = outcome.amountMinor;
    const amountKnown = typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0;
    const unverifiedReason: PaymentExceptionReason | null =
      outcome.currency !== null && outcome.currency !== 'ZMW'
        ? PaymentExceptionReason.CURRENCY_MISMATCH
        : !amountKnown || outcome.currency === null
          ? PaymentExceptionReason.AMOUNT_UNVERIFIED
          : null;

    const booking =
      !unverifiedReason && payment.bookingId
        ? await tx.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId)
        : null;
    const parcel =
      !unverifiedReason && payment.parcelId
        ? await tx.get<ParcelDoc>(Collections.PARCELS, payment.parcelId)
        : null;
    const amountMatches = amountKnown && amount === payment.amountMinor;
    const bookingOpen =
      booking !== null &&
      (booking.status === BookingStatus.PENDING_PAYMENT ||
        booking.status === BookingStatus.EXPIRED);
    const trip =
      booking && bookingOpen && amountMatches
        ? await tx.get<TripDoc>(Collections.TRIPS, booking.tripId)
        : null;
    const seats: (TripSeatDoc | null)[] = [];
    if (booking && trip) {
      for (const p of booking.passengers) {
        seats.push(await tx.get<TripSeatDoc>(tripSeatsPath(booking.tripId), p.seatLabel));
      }
    }
    // C1: the commission rule is read here, before the first write.
    const bookingRule =
      booking && trip && booking.commissionRuleId
        ? await tx.get<CommissionRuleDoc>(Collections.COMMISSION_RULES, booking.commissionRuleId)
        : null;
    const parcelPayable =
      parcel !== null &&
      parcel.paymentStatus !== ParcelPaymentStatus.PAID &&
      parcel.paymentStatus !== ParcelPaymentStatus.REFUNDED &&
      canParcelTransition(parcel.status, ParcelStatus.ACCEPTED);
    const operator =
      parcel && parcelPayable && amountMatches
        ? await tx.get<OperatorDoc>(Collections.OPERATORS, parcel.operatorId)
        : null;
    const parcelRule = operator ? await resolveCommissionRule(tx, operator, now) : null;

    // ------------------------------------------------------------ decide
    const raiseException = (
      reason: PaymentExceptionReason,
      patch: Partial<PaymentDoc>,
    ): PaymentDoc => {
      const doc: PaymentDoc = {
        ...payment,
        ...patch,
        exceptionReason: reason,
        exceptionStatus: PaymentExceptionStatus.OPEN,
        updatedAt: now,
      };
      tx.set(Collections.PAYMENTS, payment.id, asDoc(doc));
      writeOutbox(tx, now, deps.newId(), {
        type: OutboxEventType.PAYMENT_EXCEPTION,
        operatorId: payment.operatorId,
        aggregateType: 'payment',
        aggregateId: payment.id,
        payload: {
          paymentId: payment.id,
          bookingId: payment.bookingId,
          parcelId: payment.parcelId,
          reason,
        },
        correlationId: ctx.audit.correlationId,
      });
      auditEvent(tx, ctx, {
        action: 'payment.exception',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Payment ${payment.paymentReference} needs review: ${reason}`,
      });
      return doc;
    };

    if (unverifiedReason) {
      // Money may have moved but cannot be recorded in ZMW: no status change, no ledger, no
      // tickets. Flag once; a later verified result is re-evaluated from scratch.
      if (
        payment.exceptionStatus === PaymentExceptionStatus.OPEN &&
        payment.exceptionReason === unverifiedReason
      ) {
        return payment;
      }
      return raiseException(unverifiedReason, {
        providerTransactionId: outcome.providerTransactionId ?? payment.providerTransactionId,
      });
    }

    // From here the money is verified as `amount` ZMW: record it, whatever happens next.
    const received = amount as number;
    assertTransition('payment', PAYMENT_TRANSITIONS, payment.status, PaymentStatus.SUCCESSFUL);
    const succeeded: PaymentDoc = {
      ...payment,
      status: PaymentStatus.SUCCESSFUL,
      providerTransactionId: outcome.providerTransactionId ?? payment.providerTransactionId,
      failureReason: null,
      confirmedAt: now,
      confirmedVia: outcome.via,
      receivedAmountMinor: received,
      refundReservedMinor: reservedOf(payment),
      updatedAt: now,
    };
    const ruleId = booking?.commissionRuleId ?? parcelRule?.id ?? null;
    writeGrossReceipt(tx, deps.newId, ledgerBase(ctx, now, succeeded, ruleId), received);

    if (!amountMatches) {
      if (booking && bookingOpen) {
        assertTransition(
          'booking',
          BOOKING_TRANSITIONS,
          booking.status,
          BookingStatus.PAYMENT_EXCEPTION,
        );
        tx.set(
          Collections.BOOKINGS,
          booking.id,
          asDoc({
            ...booking,
            status: BookingStatus.PAYMENT_EXCEPTION,
            paymentId: payment.id,
            updatedAt: now,
          }),
        );
      }
      return raiseException(PaymentExceptionReason.AMOUNT_MISMATCH, succeeded);
    }

    // ---- parcel
    if (payment.parcelId) {
      if (!parcel || !parcelPayable) {
        const duplicate =
          parcel?.paymentStatus === ParcelPaymentStatus.PAID && parcel.paymentId !== payment.id;
        return raiseException(
          duplicate ? PaymentExceptionReason.DUPLICATE_PAYMENT : PaymentExceptionReason.NOT_PAYABLE,
          succeeded,
        );
      }
      tx.set(Collections.PAYMENTS, payment.id, asDoc(succeeded));
      const paidParcel: ParcelDoc = {
        ...parcel,
        paymentStatus: ParcelPaymentStatus.PAID,
        paymentId: payment.id,
        status: ParcelStatus.ACCEPTED,
        lastEventAt: now,
      };
      tx.set(Collections.PARCELS, parcel.id, asDoc(paidParcel));
      tx.set(
        parcelEventsPath(parcel.id),
        `${now.toMillis()}_${deps.newId()}`,
        asDoc({
          parcelId: parcel.id,
          operatorId: parcel.operatorId,
          fromStatus: parcel.status,
          toStatus: paidParcel.status,
          action: 'PAYMENT',
          at: now,
          stationId: parcel.registeredAtStationId,
          location: null,
          employeeUid: ctx.actor.uid,
          tripId: parcel.tripId,
          deviceId: null,
          notes: `Paid ${payment.amountMinor} ngwee via ${payment.provider}`,
        }),
      );
      // H8: parcel revenue goes through the ledger like ticket revenue.
      writeSaleSplit(tx, deps.newId, ledgerBase(ctx, now, succeeded, parcelRule?.id ?? null), {
        bookingFeeMinor: 0,
        commissionBaseMinor: received,
        rule: parcelRule,
        kind: 'PARCEL',
      });
      auditEvent(tx, ctx, {
        action: 'payment.succeeded',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Parcel ${parcel.trackingNumber} paid ${payment.amountMinor} ngwee`,
      });
      return succeeded;
    }

    // ---- booking
    if (!booking) return raiseException(PaymentExceptionReason.NOT_PAYABLE, succeeded);

    if (!bookingOpen) {
      // CONFIRMED / PAYMENT_EXCEPTION by another payment = duplicate; CANCELLED / REFUNDED = not
      // payable. The booking is left alone (no illegal transition); the money is held for review.
      const duplicate =
        booking.status === BookingStatus.CONFIRMED ||
        booking.status === BookingStatus.PAYMENT_EXCEPTION;
      return raiseException(
        duplicate ? PaymentExceptionReason.DUPLICATE_PAYMENT : PaymentExceptionReason.NOT_PAYABLE,
        succeeded,
      );
    }

    const ours = trip !== null && seatsAreOurs(booking, seats);
    if (booking.status === BookingStatus.PENDING_PAYMENT && ours && trip) {
      tx.set(Collections.PAYMENTS, payment.id, asDoc(succeeded));
      confirmBookingWrites(tx, deps, ctx, {
        booking,
        trip,
        seats: seats as TripSeatDoc[],
        payment: succeeded,
        rule: bookingRule,
        now,
      });
      auditEvent(tx, ctx, {
        action: 'payment.succeeded',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Payment ${payment.paymentReference} confirmed booking ${booking.bookingReference}`,
      });
      return succeeded;
    }

    // Seats lost, or the booking already expired: money taken, nothing to confirm. Never
    // silently confirm; hold the booking in PAYMENT_EXCEPTION for a refund or rebook (H9).
    assertTransition(
      'booking',
      BOOKING_TRANSITIONS,
      booking.status,
      BookingStatus.PAYMENT_EXCEPTION,
    );
    tx.set(
      Collections.BOOKINGS,
      booking.id,
      asDoc({
        ...booking,
        status: BookingStatus.PAYMENT_EXCEPTION,
        paymentId: payment.id,
        updatedAt: now,
      }),
    );
    return raiseException(
      ours ? PaymentExceptionReason.NOT_PAYABLE : PaymentExceptionReason.SEATS_LOST,
      succeeded,
    );
  });
}

// ---------------------------------------------------------------- initiatePayment

interface PreparedPayment {
  paymentId: string;
  description: string;
}

export async function initiatePayment(
  deps: Deps,
  ctx: ServiceCtx,
  input: InitiatePaymentInput,
): Promise<PaymentStatusView> {
  const { actor } = ctx;
  // L2 (part of H4): a disabled provider is refused before anything is written.
  providerFor(input.provider);
  const idem = {
    uid: actor.uid,
    scope: 'payments-initiatePayment',
    key: input.idempotencyKey,
    request: input,
  };

  const prepared = await deps.store.runTransaction<PreparedPayment>(
    async (tx) => {
      const now = nowOf(deps);
      const booking = input.bookingId
        ? await tx.get<BookingDoc>(Collections.BOOKINGS, input.bookingId)
        : null;
      if (input.bookingId && !booking) throw notFound('Booking');
      const parcel = input.parcelId
        ? await tx.get<ParcelDoc>(Collections.PARCELS, input.parcelId)
        : null;
      if (input.parcelId && !parcel) throw notFound('Parcel');
      if (booking && parcel) {
        throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Exactly one of bookingId or parcelId');
      }
      const target = booking ?? parcel;
      if (!target) {
        throw new AppError(AppErrorCode.VALIDATION_FAILED, 'A booking or parcel is required');
      }

      // H1: the booking's customer, staff of the owning operator, or platform staff only.
      const isOwner = booking !== null && booking.customerUid === actor.uid;
      const crossTenant = isOwner
        ? false
        : assertPaymentTenant(actor, target.operatorId).crossTenant;

      const existingId = booking?.paymentId ?? parcel?.paymentId ?? null;
      const existing = existingId
        ? await tx.get<PaymentDoc>(Collections.PAYMENTS, existingId)
        : null;

      if (booking) {
        if (booking.status !== BookingStatus.PENDING_PAYMENT) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Booking is ${booking.status}, not awaiting payment`,
          );
        }
        if (booking.expiresAt.toMillis() <= now.toMillis()) {
          throw new AppError(AppErrorCode.HOLD_EXPIRED, 'The seat hold has expired');
        }
      }
      if (parcel) {
        if (parcel.paymentStatus !== ParcelPaymentStatus.UNPAID) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Parcel is ${parcel.paymentStatus}, not awaiting payment`,
          );
        }
        if (!canParcelTransition(parcel.status, ParcelStatus.ACCEPTED)) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Parcel is ${parcel.status}, not awaiting payment`,
          );
        }
      }
      const description = booking
        ? `Bus-It ${booking.bookingReference}`
        : `Bus-It parcel ${parcel!.trackingNumber}`;

      // H2: at most one live payment per booking/parcel. A retry (any key) reuses it. A live
      // payment past its own expiry is superseded; if it still succeeds later it is recorded as
      // a DUPLICATE_PAYMENT exception, never lost.
      if (
        existing &&
        LIVE_PAYMENT_STATUSES.includes(existing.status) &&
        existing.expiresAt.toMillis() > now.toMillis()
      ) {
        if (existing.provider !== input.provider) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            'Another payment is already in progress for this item',
            { paymentId: existing.id },
          );
        }
        return { paymentId: existing.id, description };
      }
      if (existing && existing.status === PaymentStatus.SUCCESSFUL) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          'This item has already been paid',
          { paymentId: existing.id },
        );
      }

      const amountMinor = booking ? booking.totalMinor : parcel!.chargeMinor;
      const paymentId = deps.newId();
      const reference = newPaymentReference();
      const operatorId = target.operatorId;
      await assertUniquesFree(tx, [paymentRefUnique(reference, paymentId, operatorId)]);

      if (booking) {
        // One extension, capped at SEAT_HOLD_MAX_TOTAL_MINUTES from creation.
        const expiresMs = booking.expiresAt.toMillis();
        const extendedMs = Math.min(
          expiresMs + 5 * MINUTE_MS,
          booking.createdAt.toMillis() + SEAT_HOLD_MAX_TOTAL_MINUTES * MINUTE_MS,
        );
        tx.set(
          Collections.BOOKINGS,
          booking.id,
          asDoc({
            ...booking,
            paymentId,
            expiresAt: extendedMs > expiresMs ? instant(new Date(extendedMs)) : booking.expiresAt,
          }),
        );
      } else if (parcel) {
        tx.update(Collections.PARCELS, parcel.id, { paymentId });
      }
      createUniques(tx, now, [paymentRefUnique(reference, paymentId, operatorId)]);

      const payment: PaymentDoc = {
        id: paymentId,
        paymentReference: reference,
        purpose: booking ? PaymentPurpose.BOOKING : PaymentPurpose.PARCEL,
        bookingId: booking?.id ?? null,
        parcelId: parcel?.id ?? null,
        method: PaymentMethod.MOBILE_MONEY,
        provider: input.provider,
        channel: booking?.channel ?? SalesChannel.COUNTER,
        amountMinor,
        currency: 'ZMW',
        status: PaymentStatus.INITIATED,
        payerMsisdn: input.payerMsisdn,
        initiatedByUid: actor.uid,
        cashierShiftId: booking?.cashierShiftId ?? parcel?.cashierShiftId ?? null,
        providerTransactionId: null,
        failureReason: null,
        expiresAt: instant(new Date(now.toMillis() + 15 * MINUTE_MS)),
        confirmedAt: null,
        confirmedVia: null,
        refundedMinor: 0,
        refundReservedMinor: 0,
        receivedAmountMinor: null,
        exceptionReason: null,
        exceptionStatus: null,
        chargeRequestedAt: null,
        providerFeeMinor: 0,
        isMock: input.provider === PaymentProviderId.MOCK,
        schemaVersion: 1,
        operatorId,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };
      tx.create(Collections.PAYMENTS, paymentId, asDoc(payment));
      auditEvent(tx, ctx, {
        action: 'payment.initiated',
        targetCollection: Collections.PAYMENTS,
        targetId: paymentId,
        operatorId,
        crossTenant,
        summary: `Payment ${reference} initiated for ${amountMinor} ngwee`,
      });
      return { paymentId, description };
    },
    { idempotency: idem },
  );

  const instruction = await chargeIfDue(deps, prepared, input.payerMsisdn);
  const final = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, prepared.paymentId);
  if (!final) throw notFound('Payment');
  return view(final, instruction);
}

/**
 * H4: charges an INITIATED payment at most once per CHARGE_RETRY_AFTER_MS, and never touches a
 * payment that has moved on (PENDING, SUCCESSFUL, ...). A replay of initiatePayment therefore
 * never re-prompts the payer and never regresses a status.
 */
async function chargeIfDue(
  deps: Deps,
  prepared: PreparedPayment,
  payerMsisdn: string,
): Promise<string | null> {
  const claim = await deps.store.runTransaction(async (tx) => {
    const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, prepared.paymentId);
    if (!current || current.status !== PaymentStatus.INITIATED) return null;
    const now = nowOf(deps);
    const last = current.chargeRequestedAt?.toMillis() ?? null;
    if (last !== null && now.toMillis() - last < CHARGE_RETRY_AFTER_MS) return null;
    tx.update(Collections.PAYMENTS, current.id, { chargeRequestedAt: now, updatedAt: now });
    return current;
  });
  if (!claim) return null;

  // Provider call happens outside the transaction: it is a network side effect. A throw (e.g. a
  // timeout after the provider accepted the charge) leaves the payment INITIATED: its outcome
  // is unknown, so reconciliation decides, and a later verified success is still recorded.
  const result = await providerFor(claim.provider).charge({
    paymentReference: claim.paymentReference,
    amountMinor: claim.amountMinor,
    currency: 'ZMW',
    payerMsisdn: claim.payerMsisdn ?? payerMsisdn,
    description: prepared.description,
    idempotencyKey: claim.paymentReference,
  });

  await deps.store.runTransaction(async (tx) => {
    const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, claim.id);
    if (!current) return;
    const now = nowOf(deps);
    const patch: Record<string, unknown> = { updatedAt: now };
    if (!current.providerTransactionId && result.providerTransactionId) {
      patch.providerTransactionId = result.providerTransactionId;
    }
    if (current.status === PaymentStatus.INITIATED) {
      // A synchronous SUCCESSFUL is not trusted on its own: it carries no verified amount, so
      // it is treated as PENDING and confirmed by the webhook or the status query.
      const to = result.status === 'FAILED' ? PaymentStatus.FAILED : PaymentStatus.PENDING;
      assertTransition('payment', PAYMENT_TRANSITIONS, current.status, to);
      patch.status = to;
      if (to === PaymentStatus.FAILED) patch.failureReason = result.failureReason;
    }
    tx.update(Collections.PAYMENTS, current.id, patch);
  });
  return result.instruction;
}

// ---------------------------------------------------------------- getPaymentStatus

export async function getPaymentStatus(
  deps: Deps,
  ctx: ServiceCtx,
  input: GetPaymentStatusInput,
): Promise<PaymentStatusView> {
  const payment = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, input.paymentId);
  if (!payment) throw notFound('Payment');
  const isOwner = payment.initiatedByUid === ctx.actor.uid;
  if (!isOwner) {
    if (!ctx.actor.permissions.has(Permission.PAYMENT_READ)) throw notFound('Payment');
    assertPaymentTenant(ctx.actor, payment.operatorId);
  }

  if (!LIVE_PAYMENT_STATUSES.includes(payment.status)) return view(payment);
  const ageMs = nowOf(deps).toMillis() - payment.createdAt.toMillis();
  if (ageMs < STATUS_QUERY_AFTER_MS) return view(payment);

  const provider = providerFor(payment.provider);
  const result = await provider.status(payment.paymentReference, payment.providerTransactionId);
  if (result.status === 'PENDING') return view(payment);
  const updated = await applyVerifiedPaymentResult(deps, ctx, payment.id, {
    status: result.status === 'SUCCESSFUL' ? 'SUCCESSFUL' : 'FAILED',
    providerTransactionId: result.providerTransactionId,
    failureReason: result.failureReason,
    via: 'STATUS_QUERY',
    amountMinor: result.amountMinor,
    currency: result.currency,
  });
  return view(updated);
}

// ---------------------------------------------------------------- refunds

/** Refundable amount left on a payment (received - refunded - reserved). */
export const refundableOf = (p: PaymentDoc): number =>
  Math.max(0, receivedOf(p) - p.refundedMinor - reservedOf(p));

/**
 * Policy REFUND_REQUIRES_CANCELLED_BOOKING: the payment that backs a booking's live tickets (or
 * a live parcel) is refundable only after cancellation.
 */
function assertRefundableTarget(
  payment: PaymentDoc,
  booking: BookingDoc | null,
  parcel: ParcelDoc | null,
): void {
  if (!REFUND_REQUIRES_CANCELLED_BOOKING) return;
  if (booking && booking.paymentId === payment.id && booking.status === BookingStatus.CONFIRMED) {
    throw new AppError(
      AppErrorCode.INVALID_STATE_TRANSITION,
      'Cancel the booking before refunding the payment for its tickets',
    );
  }
  if (parcel && parcel.paymentId === payment.id && parcel.status !== ParcelStatus.CANCELLED) {
    throw new AppError(
      AppErrorCode.INVALID_STATE_TRANSITION,
      'Cancel the parcel before refunding its payment',
    );
  }
}

/**
 * Creates a REQUESTED refund and reserves its amount on the payment. Writes only; the caller
 * read the payment in the same transaction. Shared by requestRefund, cancelBooking (via
 * `reserveRefund` export) and exception resolution.
 */
export function writeRefundRequest(
  tx: Tx,
  deps: Deps,
  ctx: ServiceCtx,
  input: {
    payment: PaymentDoc;
    amountMinor: number;
    reason: string;
    now: Instant;
    crossTenant: boolean;
  },
): RefundDoc {
  const { payment, amountMinor, now } = input;
  if (amountMinor <= 0) {
    throw new AppError(AppErrorCode.PAYMENT_AMOUNT_MISMATCH, 'Nothing left to refund');
  }
  if (addMinor(payment.refundedMinor, reservedOf(payment), amountMinor) > receivedOf(payment)) {
    throw new AppError(
      AppErrorCode.PAYMENT_AMOUNT_MISMATCH,
      'Refunds would exceed the amount received',
      { refundableMinor: refundableOf(payment) },
    );
  }
  const id = deps.newId();
  const refund: RefundDoc = {
    id,
    paymentId: payment.id,
    bookingId: payment.bookingId,
    parcelId: payment.parcelId,
    amountMinor,
    currency: 'ZMW',
    reason: input.reason,
    status: RefundStatus.REQUESTED,
    requestedBy: ctx.actor.uid,
    approvedBy: null,
    approvedAt: null,
    providerRefundId: null,
    completedAt: null,
    failureReason: null,
    cashierShiftId: null,
    schemaVersion: 1,
    operatorId: payment.operatorId,
    createdAt: now,
    createdBy: ctx.actor.uid,
    updatedAt: now,
    updatedBy: ctx.actor.uid,
  };
  tx.create(Collections.REFUNDS, id, asDoc(refund));
  tx.update(Collections.PAYMENTS, payment.id, {
    refundReservedMinor: addMinor(reservedOf(payment), amountMinor),
    updatedAt: now,
    updatedBy: ctx.actor.uid,
  });
  auditEvent(tx, ctx, {
    action: 'refund.requested',
    targetCollection: Collections.REFUNDS,
    targetId: id,
    operatorId: payment.operatorId,
    crossTenant: input.crossTenant,
    summary: `Refund of ${amountMinor} ngwee requested: ${input.reason}`,
  });
  return refund;
}

export async function requestRefund(
  deps: Deps,
  ctx: ServiceCtx,
  input: RequestRefundInput,
): Promise<{ id: string }> {
  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, input.paymentId);
      if (!payment) throw notFound('Payment');
      const { crossTenant } = assertPaymentTenant(
        ctx.actor,
        payment.operatorId,
        input.targetOperatorId,
      );
      if (payment.status !== PaymentStatus.SUCCESSFUL) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          `Only a successful payment can be refunded (is ${payment.status})`,
        );
      }
      const booking = payment.bookingId
        ? await tx.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId)
        : null;
      const parcel = payment.parcelId
        ? await tx.get<ParcelDoc>(Collections.PARCELS, payment.parcelId)
        : null;
      assertRefundableTarget(payment, booking, parcel);
      const refund = writeRefundRequest(tx, deps, ctx, {
        payment,
        amountMinor: input.amountMinor ?? refundableOf(payment),
        reason: input.reason,
        now,
        crossTenant,
      });
      return { id: refund.id };
    },
    {
      idempotency: {
        uid: ctx.actor.uid,
        scope: 'payments-requestRefund',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

interface RefundContext {
  refund: RefundDoc;
  payment: PaymentDoc;
  booking: BookingDoc | null;
  parcel: ParcelDoc | null;
  tickets: TicketDoc[];
  entries: LedgerEntryDoc[];
}

/** Reads everything a refund completion writes to. Call first in the transaction. */
async function readRefundContext(tx: Tx, refund: RefundDoc): Promise<RefundContext> {
  const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, refund.paymentId);
  if (!payment) throw notFound('Payment');
  const booking = payment.bookingId
    ? await tx.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId)
    : null;
  const parcel = payment.parcelId
    ? await tx.get<ParcelDoc>(Collections.PARCELS, payment.parcelId)
    : null;
  const tickets =
    booking && booking.paymentId === payment.id
      ? await tx.query<TicketDoc>(Collections.TICKETS, [
          { field: 'bookingId', op: '==', value: booking.id },
        ])
      : [];
  const entries = await tx.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
    { field: 'paymentId', op: '==', value: payment.id },
  ]);
  return { refund, payment, booking, parcel, tickets, entries };
}

/**
 * Completes an APPROVED/PROCESSING refund (writes only): moves the reservation to
 * `refundedMinor` with a hard cap, writes the REFUND and reversing entries (H6), and when the
 * payment is fully refunded marks the payment REFUNDED, a cancelled booking REFUNDED with its
 * cancelled tickets, and a cancelled parcel REFUNDED.
 */
function completeRefundWrites(
  tx: Tx,
  deps: Deps,
  ctx: ServiceCtx,
  rc: RefundContext,
  input: {
    now: Instant;
    providerRefundId: string | null;
    cashierShiftId: string | null;
    crossTenant: boolean;
  },
): void {
  const { refund, payment, booking, parcel, tickets, entries } = rc;
  const { now } = input;
  assertTransition('refund', REFUND_TRANSITIONS, refund.status, RefundStatus.COMPLETED);
  const received = receivedOf(payment);
  const refundedMinor = addMinor(payment.refundedMinor, refund.amountMinor);
  if (refundedMinor > received) {
    // Unreachable while reservations hold; refuse rather than over-refund.
    throw new AppError(AppErrorCode.PAYMENT_AMOUNT_MISMATCH, 'Refund exceeds the amount received');
  }
  const reserved = Math.max(0, subtractMinor(reservedOf(payment), refund.amountMinor));
  const fully = refundedMinor >= received;

  tx.set(
    Collections.REFUNDS,
    refund.id,
    asDoc({
      ...refund,
      status: RefundStatus.COMPLETED,
      providerRefundId: input.providerRefundId ?? refund.providerRefundId,
      cashierShiftId: input.cashierShiftId ?? refund.cashierShiftId ?? null,
      completedAt: now,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    }),
  );
  tx.update(Collections.PAYMENTS, payment.id, {
    refundedMinor,
    refundReservedMinor: reserved,
    status: fully ? PaymentStatus.REFUNDED : PaymentStatus.SUCCESSFUL,
    ...(fully && payment.exceptionStatus === PaymentExceptionStatus.OPEN
      ? { exceptionStatus: PaymentExceptionStatus.RESOLVED }
      : {}),
    updatedAt: now,
    updatedBy: ctx.actor.uid,
  });

  if (fully && booking && booking.paymentId === payment.id) {
    if (canBookingTransition(booking.status, BookingStatus.REFUNDED)) {
      tx.update(Collections.BOOKINGS, booking.id, {
        status: BookingStatus.REFUNDED,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
    }
    for (const t of tickets) {
      if (!canTicketTransition(t.status, TicketStatus.REFUNDED)) continue;
      tx.update(Collections.TICKETS, t.id, {
        status: TicketStatus.REFUNDED,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
    }
  }
  if (fully && parcel && parcel.paymentId === payment.id) {
    tx.update(Collections.PARCELS, parcel.id, {
      paymentStatus: ParcelPaymentStatus.REFUNDED,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
  }

  writeRefundLedger(tx, deps.newId, ledgerBase(ctx, now, payment, null), {
    refundId: refund.id,
    refundMinor: refund.amountMinor,
    priorRefundedMinor: payment.refundedMinor,
    paymentEntries: entries,
    receivedMinor: received,
    reverseSplit: REFUND_REVERSES_SPLIT_PRO_RATA,
  });
  writeOutbox(tx, now, deps.newId(), {
    type: OutboxEventType.REFUND_COMPLETED,
    operatorId: payment.operatorId,
    aggregateType: 'refund',
    aggregateId: refund.id,
    payload: { refundId: refund.id, paymentId: payment.id, amountMinor: refund.amountMinor },
    correlationId: ctx.audit.correlationId,
  });
  auditEvent(tx, ctx, {
    action: 'refund.completed',
    targetCollection: Collections.REFUNDS,
    targetId: refund.id,
    operatorId: refund.operatorId,
    crossTenant: input.crossTenant,
    summary: `Refund of ${refund.amountMinor} ngwee completed`,
  });
}

type DecidePlan =
  | { kind: 'done' }
  | { kind: 'provider'; refund: RefundDoc; payment: PaymentDoc; crossTenant: boolean };

/**
 * C3: approval is a three-step protocol.
 *   1. Transaction: REQUESTED -> APPROVED, re-checking the payment status, the cancel policy and
 *      the cap with the reservation. Concurrent approvals serialise here: only one wins.
 *   2. Provider refund outside any transaction, keyed by the refund id (provider idempotency).
 *   3. Transaction: APPROVED -> COMPLETED / PROCESSING / FAILED, asserting the state again.
 * Cash refunds stop at APPROVED and are paid out by payments-payCashRefund (H6).
 */
export async function decideRefund(
  deps: Deps,
  ctx: ServiceCtx,
  input: DecideRefundInput,
): Promise<{ id: string }> {
  const plan = await deps.store.runTransaction<DecidePlan>(async (tx) => {
    const now = nowOf(deps);
    const refund = await tx.get<RefundDoc>(Collections.REFUNDS, input.refundId);
    if (!refund) throw notFound('Refund');
    const { crossTenant } = assertPaymentTenant(
      ctx.actor,
      refund.operatorId,
      input.targetOperatorId,
    );
    const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, refund.paymentId);
    if (!payment) throw notFound('Payment');
    const booking = payment.bookingId
      ? await tx.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId)
      : null;
    const parcel = payment.parcelId
      ? await tx.get<ParcelDoc>(Collections.PARCELS, payment.parcelId)
      : null;
    const isCash = payment.provider === PaymentProviderId.CASH_COUNTER;

    if (!input.approve) {
      if (refund.status === RefundStatus.REJECTED) return { kind: 'done' };
      if (refund.status !== RefundStatus.REQUESTED) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          `Refund is ${refund.status}, not awaiting a decision`,
        );
      }
      assertTransition('refund', REFUND_TRANSITIONS, refund.status, RefundStatus.REJECTED);
      tx.set(
        Collections.REFUNDS,
        refund.id,
        asDoc({
          ...refund,
          status: RefundStatus.REJECTED,
          approvedBy: ctx.actor.uid,
          approvedAt: now,
          failureReason: input.reason,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
      tx.update(Collections.PAYMENTS, payment.id, {
        refundReservedMinor: Math.max(0, reservedOf(payment) - refund.amountMinor),
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
      auditEvent(tx, ctx, {
        action: 'refund.rejected',
        targetCollection: Collections.REFUNDS,
        targetId: refund.id,
        operatorId: refund.operatorId,
        crossTenant,
        summary: `Refund rejected: ${input.reason}`,
      });
      return { kind: 'done' };
    }

    if (refund.status === RefundStatus.PROCESSING) return { kind: 'done' };
    if (refund.status === RefundStatus.APPROVED) {
      // In flight (or a cash refund awaiting payout): a repeat approval is a no-op, except a
      // provider call that never came back, which may be retried after the window.
      const since = now.toMillis() - (refund.approvedAt?.toMillis() ?? 0);
      if (isCash || since < REFUND_RETRY_AFTER_MS) return { kind: 'done' };
      tx.update(Collections.REFUNDS, refund.id, {
        approvedAt: now,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
      return { kind: 'provider', refund: { ...refund, approvedAt: now }, payment, crossTenant };
    }
    if (refund.status !== RefundStatus.REQUESTED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Refund is ${refund.status}, not awaiting a decision`,
      );
    }
    assertTransition('refund', REFUND_TRANSITIONS, refund.status, RefundStatus.APPROVED);
    if (payment.status !== PaymentStatus.SUCCESSFUL) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Payment is ${payment.status}; it cannot be refunded`,
      );
    }
    assertRefundableTarget(payment, booking, parcel);
    // The cap, counting every other reservation. A refund created before reservations existed
    // is not in refundReservedMinor yet; normalise it in now.
    const otherReserved = Math.max(0, reservedOf(payment) - refund.amountMinor);
    if (addMinor(payment.refundedMinor, otherReserved, refund.amountMinor) > receivedOf(payment)) {
      throw new AppError(
        AppErrorCode.PAYMENT_AMOUNT_MISMATCH,
        'Refunds would exceed the amount received',
      );
    }
    const approved: RefundDoc = {
      ...refund,
      status: RefundStatus.APPROVED,
      approvedBy: ctx.actor.uid,
      approvedAt: now,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };
    tx.set(Collections.REFUNDS, refund.id, asDoc(approved));
    tx.update(Collections.PAYMENTS, payment.id, {
      refundReservedMinor: addMinor(otherReserved, refund.amountMinor),
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    auditEvent(tx, ctx, {
      action: 'refund.approved',
      targetCollection: Collections.REFUNDS,
      targetId: refund.id,
      operatorId: refund.operatorId,
      crossTenant,
      summary: `Refund of ${refund.amountMinor} ngwee approved: ${input.reason}`,
    });
    return isCash ? { kind: 'done' } : { kind: 'provider', refund: approved, payment, crossTenant };
  });

  if (plan.kind === 'done') return { id: input.refundId };

  const { refund, payment, crossTenant } = plan;
  // A throw here (timeout, outage) leaves the refund APPROVED with its amount still reserved:
  // nothing is lost and a later approval retries with the same refund reference.
  const result: RefundResult = await providerFor(payment.provider).refund({
    refundReference: refund.id,
    paymentReference: payment.paymentReference,
    providerTransactionId: payment.providerTransactionId,
    amountMinor: refund.amountMinor,
    reason: refund.reason,
  });

  await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const current = await tx.get<RefundDoc>(Collections.REFUNDS, refund.id);
    if (!current) throw notFound('Refund');
    if (current.status !== RefundStatus.APPROVED && current.status !== RefundStatus.PROCESSING) {
      return; // completed by a concurrent attempt
    }
    const rc = await readRefundContext(tx, current);
    if (result.status === 'FAILED') {
      assertTransition('refund', REFUND_TRANSITIONS, current.status, RefundStatus.FAILED);
      tx.set(
        Collections.REFUNDS,
        current.id,
        asDoc({
          ...current,
          status: RefundStatus.FAILED,
          failureReason: result.failureReason ?? 'Provider refund failed',
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
      tx.update(Collections.PAYMENTS, rc.payment.id, {
        refundReservedMinor: Math.max(0, reservedOf(rc.payment) - current.amountMinor),
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
      auditEvent(tx, ctx, {
        action: 'refund.failed',
        targetCollection: Collections.REFUNDS,
        targetId: current.id,
        operatorId: current.operatorId,
        crossTenant,
        summary: `Provider refund failed: ${result.failureReason ?? 'unknown'}`,
      });
      return;
    }
    if (result.status === 'PENDING') {
      if (current.status === RefundStatus.PROCESSING) return;
      assertTransition('refund', REFUND_TRANSITIONS, current.status, RefundStatus.PROCESSING);
      tx.set(
        Collections.REFUNDS,
        current.id,
        asDoc({
          ...current,
          status: RefundStatus.PROCESSING,
          providerRefundId: result.providerRefundId,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
      return;
    }
    completeRefundWrites(tx, deps, ctx, rc, {
      now,
      providerRefundId: result.providerRefundId,
      cashierShiftId: null,
      crossTenant,
    });
  });

  if (result.status === 'FAILED') {
    throw new AppError(
      AppErrorCode.PAYMENT_PROVIDER_ERROR,
      result.failureReason ?? 'Provider refund failed',
    );
  }
  return { id: refund.id };
}

/**
 * H6: a cashier pays out an APPROVED cash refund from their OPEN shift. The drawer's expected
 * cash drops by the amount (`cashRefundsMinor`), so the shift variance stays honest.
 */
export async function payCashRefund(
  deps: Deps,
  ctx: ServiceCtx,
  input: PayCashRefundInput,
): Promise<{ id: string }> {
  const scope = requireTenant(ctx.actor);
  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const refund = await tx.get<RefundDoc>(Collections.REFUNDS, input.refundId);
      if (!refund || refund.operatorId !== scope.operatorId) throw notFound('Refund');
      const shifts = await tx.query<CashierShiftDoc>(Collections.CASHIER_SHIFTS, [
        { field: 'agentUid', op: '==', value: ctx.actor.uid },
        { field: 'status', op: '==', value: 'OPEN' },
      ]);
      const shift = shifts.find((s) => s.operatorId === scope.operatorId) ?? null;
      if (!shift) {
        throw new AppError(AppErrorCode.SHIFT_NOT_OPEN, 'Open a cashier shift to pay out cash');
      }
      const rc = await readRefundContext(tx, refund);
      if (rc.payment.provider !== PaymentProviderId.CASH_COUNTER) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          'Only cash payments are refunded in cash',
        );
      }
      if (refund.status !== RefundStatus.APPROVED) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          `Refund is ${refund.status}, not approved for payout`,
        );
      }
      // The drawer can only pay out cash it holds (keeps closeShift's expected cash >= 0).
      const drawerMinor =
        shift.openingFloatMinor + shift.cashSalesMinor - (shift.cashRefundsMinor ?? 0);
      if (refund.amountMinor > drawerMinor) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'Not enough cash in this shift drawer for the refund',
          { drawerMinor },
        );
      }
      completeRefundWrites(tx, deps, ctx, rc, {
        now,
        providerRefundId: null,
        cashierShiftId: shift.id,
        crossTenant: false,
      });
      tx.update(Collections.CASHIER_SHIFTS, shift.id, {
        cashRefundsMinor: addMinor(shift.cashRefundsMinor ?? 0, refund.amountMinor),
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
      return { id: refund.id };
    },
    {
      idempotency: {
        uid: ctx.actor.uid,
        scope: 'payments-payCashRefund',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- exceptions

/**
 * H9: resolves a booking in PAYMENT_EXCEPTION.
 *  - REFUND creates a REQUESTED refund for the whole refundable amount (reserved). It still
 *    needs an approval through payments-decideRefund (no automatic refunds); when it completes
 *    the booking becomes REFUNDED. Returns the refund id.
 *  - REBOOK_SAME_SEATS / REBOOK_OTHER_SEATS take the seats transactionally (availability
 *    checked, an expired hold counts as available), issue tickets, confirm the booking and
 *    write the revenue split, exactly like a normal confirmation. Returns the booking id.
 */
export async function resolvePaymentException(
  deps: Deps,
  ctx: ServiceCtx,
  input: ResolvePaymentExceptionInput,
): Promise<{ id: string }> {
  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const booking = await tx.get<BookingDoc>(Collections.BOOKINGS, input.bookingId);
    if (!booking) throw notFound('Booking');
    const { crossTenant } = assertPaymentTenant(
      ctx.actor,
      booking.operatorId,
      input.targetOperatorId,
    );
    if (booking.status !== BookingStatus.PAYMENT_EXCEPTION) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Booking is ${booking.status}, not in payment exception`,
      );
    }
    const payment = booking.paymentId
      ? await tx.get<PaymentDoc>(Collections.PAYMENTS, booking.paymentId)
      : null;
    if (!payment || payment.status !== PaymentStatus.SUCCESSFUL) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'The booking has no received payment to resolve',
      );
    }

    if (input.resolution === 'REFUND') {
      const refund = writeRefundRequest(tx, deps, ctx, {
        payment,
        amountMinor: refundableOf(payment),
        reason: input.reason,
        now,
        crossTenant,
      });
      auditEvent(tx, ctx, {
        action: 'payment.exception.resolved',
        targetCollection: Collections.BOOKINGS,
        targetId: booking.id,
        operatorId: booking.operatorId,
        crossTenant,
        summary: `Exception resolved as REFUND (refund ${refund.id} awaits approval): ${input.reason}`,
      });
      return { id: refund.id };
    }

    if (receivedOf(payment) !== booking.totalMinor) {
      throw new AppError(
        AppErrorCode.PAYMENT_AMOUNT_MISMATCH,
        'The amount received does not match the booking; resolve it with a refund',
      );
    }
    if (payment.refundedMinor > 0 || reservedOf(payment) > 0) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'A refund exists for this payment; it cannot be rebooked',
      );
    }
    const labels =
      input.resolution === 'REBOOK_SAME_SEATS'
        ? booking.passengers.map((p) => p.seatLabel)
        : (input.seatLabels ?? []);
    if (labels.length !== booking.passengers.length || new Set(labels).size !== labels.length) {
      throw new AppError(
        AppErrorCode.VALIDATION_FAILED,
        'Give one distinct seat per passenger',
        undefined,
        { seatLabels: [`Exactly ${booking.passengers.length} distinct seats`] },
      );
    }
    const trip = await tx.get<TripDoc>(Collections.TRIPS, booking.tripId);
    if (!trip) throw notFound('Trip');
    if (!BOOKABLE_TRIP_STATUSES.includes(trip.status)) {
      throw new AppError(AppErrorCode.TRIP_NOT_BOOKABLE, `Trip is ${trip.status}`);
    }
    const seats: TripSeatDoc[] = [];
    const unavailable: string[] = [];
    for (const label of labels) {
      const seat = await tx.get<TripSeatDoc>(tripSeatsPath(booking.tripId), label);
      if (!seat) {
        unavailable.push(label);
        continue;
      }
      const mine =
        (seat.status === SeatStatus.HELD && seat.holdId === booking.holdId) ||
        (seat.status === SeatStatus.BOOKED && seat.bookingId === booking.id);
      if (!mine && !isSeatAvailable(seat, now.toMillis())) unavailable.push(label);
      seats.push(seat);
    }
    if (unavailable.length > 0) {
      throw new AppError(AppErrorCode.SEAT_UNAVAILABLE, 'One or more seats are not available', {
        seats: unavailable,
      });
    }
    const rule = booking.commissionRuleId
      ? await tx.get<CommissionRuleDoc>(Collections.COMMISSION_RULES, booking.commissionRuleId)
      : null;

    const rebooked: BookingDoc = {
      ...booking,
      passengers: booking.passengers.map((p, i) => ({ ...p, seatLabel: labels[i] ?? p.seatLabel })),
    };
    confirmBookingWrites(tx, deps, ctx, { booking: rebooked, trip, seats, payment, rule, now });
    tx.update(Collections.PAYMENTS, payment.id, {
      exceptionStatus: PaymentExceptionStatus.RESOLVED,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    auditEvent(tx, ctx, {
      action: 'payment.exception.resolved',
      targetCollection: Collections.BOOKINGS,
      targetId: booking.id,
      operatorId: booking.operatorId,
      crossTenant,
      summary: `Exception resolved as ${input.resolution} (${labels.join(',')}): ${input.reason}`,
    });
    return { id: booking.id };
  });
}

// ---------------------------------------------------------------- dev-only mock driver

/**
 * MOCK — not for production. Drives a MOCK payment through the same verified-result path as a
 * webhook. C2: refused in production (here and by the registry's devOnly flag), refused for
 * any payment whose provider is not MOCK, and only the payer, the booking's customer or
 * platform staff may call it. Anyone else gets NOT_FOUND.
 */
export async function mockCompletePayment(
  deps: Deps,
  ctx: ServiceCtx,
  input: MockCompletePaymentInput,
): Promise<PaymentStatusView> {
  assertNotProduction('payments-mockCompletePayment');
  const payment = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, input.paymentId);
  if (!payment) throw notFound('Payment');
  let allowed = ctx.actor.isPlatform || payment.initiatedByUid === ctx.actor.uid;
  if (!allowed && payment.bookingId) {
    const booking = await deps.store.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId);
    allowed = booking !== null && booking.customerUid === ctx.actor.uid;
  }
  if (!allowed) throw notFound('Payment');
  if (payment.provider !== PaymentProviderId.MOCK) {
    throw new AppError(
      AppErrorCode.MOCK_PROVIDER_FORBIDDEN,
      'Only MOCK payments can be completed by the mock driver',
    );
  }
  providerFor(payment.provider); // asserts not-production again
  const updated = await applyVerifiedPaymentResult(deps, ctx, payment.id, {
    status: input.outcome === 'SUCCESS' ? 'SUCCESSFUL' : 'FAILED',
    providerTransactionId: payment.providerTransactionId,
    failureReason: input.outcome === 'FAILED' ? 'Simulated failure' : null,
    via: 'WEBHOOK',
    amountMinor: input.amountMinorOverride ?? payment.amountMinor,
    currency: 'ZMW',
  });
  return view(updated);
}
