/**
 * Payments module service (Week 3): provider charges, status reconciliation, refunds and
 * payment exceptions.
 *
 * Invariants:
 *  - The amount always comes from the booking/parcel, never from the client.
 *  - A payment is only ever marked SUCCESSFUL from a verified provider result (webhook,
 *    server-to-server status query, or the dev-only mock driver). Never from a client claim.
 *  - Confirming a booking, marking seats BOOKED, issuing tickets and writing the ledger all
 *    happen in the same transaction as the payment status change.
 *  - Refunds are append-only documents; the payment's `refundedMinor` never exceeds `amountMinor`.
 */
import type {
  decideRefundInput,
  getPaymentStatusInput,
  initiatePaymentInput,
  mockCompletePaymentInput,
  requestRefundInput,
  resolvePaymentExceptionInput,
} from '@bus-it/shared';
import {
  addMinor,
  AppErrorCode,
  assertTransition,
  BOOKING_TRANSITIONS,
  BookingStatus,
  calculateCommission,
  Collections,
  LedgerDirection,
  LedgerEntryType,
  lusakaDateKey,
  OutboxEventType,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Permission,
  RefundStatus,
  SalesChannel,
  SEAT_HOLD_MAX_TOTAL_MINUTES,
  SeatStatus,
  subtractMinor,
  UniqueKeyKind,
  canTicketTransition,
  type BookingDoc,
  type CommissionRuleDoc,
  type LedgerEntryDoc,
  type ParcelDoc,
  ParcelPaymentStatus,
  ParcelStatus,
  type PaymentDoc,
  type RefundDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { newPaymentReference, newTicketNumber } from '../../lib/ids.js';
import { writeOutbox } from '../../lib/outbox.js';
import { parcelEventsPath, tripSeatsPath } from '../../lib/paths.js';
import { buildTicket } from '../ticketing/service.js';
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
import { providerFor } from './providers.js';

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
  },
): void {
  audit(tx, ctx, {
    action: input.action,
    resourceType: input.targetCollection,
    resourceId: input.targetId,
    operatorId: input.operatorId,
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

// ---------------------------------------------------------------- ledger

interface LedgerBase {
  operatorId: string;
  paymentId: string | null;
  bookingId: string | null;
  parcelId: string | null;
  commissionRuleId: string | null;
  channel: SalesChannel | null;
  paymentMethod: PaymentMethod | null;
  businessDate: string;
  reversesEntryId: string | null;
  occurredAt: Instant;
  createdAt: Instant;
  createdBy: string;
  correlationId: string;
}

function writeLedger(
  tx: Tx,
  deps: Deps,
  base: LedgerBase,
  entryType: LedgerEntryDoc['entryType'],
  direction: LedgerEntryDoc['direction'],
  amountMinor: number,
): void {
  if (amountMinor <= 0) return;
  const doc: LedgerEntryDoc = {
    id: deps.newId(),
    entryType,
    direction,
    amountMinor,
    currency: 'ZMW',
    sourceType: entryType === LedgerEntryType.REFUND ? 'REFUND' : 'PAYMENT',
    sourceId: base.paymentId ?? base.bookingId ?? '',
    ...base,
  };
  tx.create(Collections.LEDGER_ENTRIES, doc.id, asDoc(doc));
}

// ---------------------------------------------------------------- confirmation

/**
 * Applies a verified provider outcome. Shared by the webhook processor, the status query and
 * the dev-only mock driver so all three take exactly the same path.
 *
 * Returns the updated payment. Idempotent: a payment already in a terminal state is returned
 * unchanged, so duplicate webhooks are harmless.
 */
export async function applyVerifiedPaymentResult(
  deps: Deps,
  ctx: ServiceCtx,
  paymentId: string,
  outcome: {
    status: 'SUCCESSFUL' | 'FAILED';
    providerTransactionId: string | null;
    failureReason: string | null;
    via: 'WEBHOOK' | 'STATUS_QUERY';
  },
): Promise<PaymentDoc> {
  return deps.store.runTransaction(async (tx) => {
    const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, paymentId);
    if (!payment) throw notFound('Payment');
    if (payment.status === PaymentStatus.SUCCESSFUL || payment.status === PaymentStatus.REFUNDED) {
      return payment;
    }
    if (payment.status === PaymentStatus.FAILED || payment.status === PaymentStatus.EXPIRED) {
      return payment;
    }
    const now = nowOf(deps);

    if (outcome.status === 'FAILED') {
      const failed: PaymentDoc = {
        ...payment,
        status: PaymentStatus.FAILED,
        providerTransactionId: outcome.providerTransactionId,
        failureReason: outcome.failureReason,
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

    // Success: confirm the booking (or parcel) and issue tickets in this same transaction.
    if (payment.parcelId) {
      const parcel = await tx.get<ParcelDoc>(Collections.PARCELS, payment.parcelId);
      if (!parcel) throw notFound('Parcel');
      const paidParcel: ParcelDoc = {
        ...parcel,
        paymentStatus: ParcelPaymentStatus.PAID,
        paymentId: payment.id,
        status: parcel.status === ParcelStatus.REGISTERED ? ParcelStatus.ACCEPTED : parcel.status,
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
      const paid: PaymentDoc = {
        ...payment,
        status: PaymentStatus.SUCCESSFUL,
        providerTransactionId: outcome.providerTransactionId,
        confirmedAt: now,
        confirmedVia: outcome.via,
      };
      tx.set(Collections.PAYMENTS, payment.id, asDoc(paid));
      auditEvent(tx, ctx, {
        action: 'payment.succeeded',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Parcel ${parcel.trackingNumber} paid ${payment.amountMinor} ngwee`,
      });
      return paid;
    }

    const booking = payment.bookingId
      ? await tx.get<BookingDoc>(Collections.BOOKINGS, payment.bookingId)
      : null;
    if (!booking) {
      // Paid against a parcel or a missing booking: record the payment only.
      const paid: PaymentDoc = {
        ...payment,
        status: PaymentStatus.SUCCESSFUL,
        providerTransactionId: outcome.providerTransactionId,
        confirmedAt: now,
        confirmedVia: outcome.via,
      };
      tx.set(Collections.PAYMENTS, payment.id, asDoc(paid));
      return paid;
    }

    const trip = await tx.get<TripDoc>(Collections.TRIPS, booking.tripId);
    if (!trip) throw notFound('Trip');

    // Seats must still be ours. If the hold expired and the seat was resold, this is a
    // payment exception: money taken, seats gone. Never silently confirm.
    const seatDocs: TripSeatDoc[] = [];
    for (const p of booking.passengers) {
      const seat = await tx.get<TripSeatDoc>(tripSeatsPath(booking.tripId), p.seatLabel);
      if (!seat) throw notFound('Seat');
      seatDocs.push(seat);
    }
    const ours = seatDocs.every(
      (s) =>
        (s.status === SeatStatus.HELD && s.holdId === booking.holdId) ||
        (s.status === SeatStatus.BOOKED && s.bookingId === booking.id),
    );
    if (!ours) {
      const exception: PaymentDoc = {
        ...payment,
        status: PaymentStatus.SUCCESSFUL,
        providerTransactionId: outcome.providerTransactionId,
        confirmedAt: now,
        confirmedVia: outcome.via,
      };
      tx.set(Collections.PAYMENTS, payment.id, asDoc(exception));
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
        }),
      );
      writeOutbox(tx, now, deps.newId(), {
        type: OutboxEventType.PAYMENT_EXCEPTION,
        operatorId: booking.operatorId,
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id, paymentId: payment.id },
        correlationId: ctx.audit.correlationId,
      });
      auditEvent(tx, ctx, {
        action: 'payment.exception',
        targetCollection: Collections.PAYMENTS,
        targetId: payment.id,
        operatorId: payment.operatorId,
        summary: `Payment ${payment.paymentReference} succeeded but seats were lost`,
      });
      return exception;
    }

    const paid: PaymentDoc = {
      ...payment,
      status: PaymentStatus.SUCCESSFUL,
      providerTransactionId: outcome.providerTransactionId,
      confirmedAt: now,
      confirmedVia: outcome.via,
    };
    tx.set(Collections.PAYMENTS, payment.id, asDoc(paid));

    assertTransition('booking', BOOKING_TRANSITIONS, booking.status, BookingStatus.CONFIRMED);
    const ticketIds: string[] = [];
    for (const [i, passenger] of booking.passengers.entries()) {
      const seat = seatDocs[i]!;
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
      }),
    );

    const rule = booking.commissionRuleId
      ? await tx.get<CommissionRuleDoc>(Collections.COMMISSION_RULES, booking.commissionRuleId)
      : null;
    const base: LedgerBase = {
      operatorId: booking.operatorId,
      paymentId: payment.id,
      bookingId: booking.id,
      parcelId: null,
      commissionRuleId: booking.commissionRuleId,
      channel: booking.channel,
      paymentMethod: payment.method,
      businessDate: lusakaDateKey(now.toDate()),
      reversesEntryId: null,
      occurredAt: now,
      createdAt: now,
      createdBy: ctx.actor.uid,
      correlationId: ctx.audit.correlationId,
    };
    writeLedger(
      tx,
      deps,
      base,
      LedgerEntryType.GROSS_RECEIPT,
      LedgerDirection.CREDIT,
      booking.totalMinor,
    );
    writeLedger(
      tx,
      deps,
      base,
      LedgerEntryType.BOOKING_FEE,
      LedgerDirection.CREDIT,
      booking.bookingFeeMinor,
    );
    if (rule) {
      const commission = calculateCommission({
        grossMinor: booking.subtotalMinor,
        percentBp: rule.ticketPercentBp,
        exempt: rule.exempt,
      });
      writeLedger(
        tx,
        deps,
        base,
        LedgerEntryType.PLATFORM_COMMISSION,
        LedgerDirection.DEBIT,
        commission.commissionMinor,
      );
      writeLedger(
        tx,
        deps,
        base,
        LedgerEntryType.OPERATOR_NET,
        LedgerDirection.CREDIT,
        commission.operatorNetMinor,
      );
    }

    writeOutbox(tx, now, deps.newId(), {
      type: OutboxEventType.BOOKING_CONFIRMED,
      operatorId: booking.operatorId,
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload: { bookingId: booking.id, ticketIds },
      correlationId: ctx.audit.correlationId,
    });
    auditEvent(tx, ctx, {
      action: 'payment.succeeded',
      targetCollection: Collections.PAYMENTS,
      targetId: payment.id,
      operatorId: payment.operatorId,
      summary: `Payment ${payment.paymentReference} confirmed booking ${booking.bookingReference}`,
    });
    return paid;
  });
}

// ---------------------------------------------------------------- initiatePayment

export async function initiatePayment(
  deps: Deps,
  ctx: ServiceCtx,
  input: InitiatePaymentInput,
): Promise<PaymentStatusView> {
  const now = nowOf(deps);
  const idem = {
    uid: ctx.actor.uid,
    scope: 'payments-initiatePayment',
    key: input.idempotencyKey,
    request: input,
  };

  const prepared = await deps.store.runTransaction(
    async (tx) => {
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
      if (booking) {
        if (booking.status !== BookingStatus.PENDING_PAYMENT) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Booking is ${booking.status}, not awaiting payment`,
          );
        }
        const expiresMs = booking.expiresAt.toMillis();
        if (expiresMs <= now.toMillis()) {
          throw new AppError(AppErrorCode.HOLD_EXPIRED, 'The seat hold has expired');
        }
        // One extension, capped at SEAT_HOLD_MAX_TOTAL_MINUTES from creation.
        const extendedMs = Math.min(
          expiresMs + 5 * MINUTE_MS,
          booking.createdAt.toMillis() + SEAT_HOLD_MAX_TOTAL_MINUTES * MINUTE_MS,
        );
        if (extendedMs > expiresMs) {
          tx.set(
            Collections.BOOKINGS,
            booking.id,
            asDoc({
              ...booking,
              expiresAt: instant(new Date(extendedMs)),
            }),
          );
        }
      }
      if (parcel) {
        if (parcel.paymentStatus !== ParcelPaymentStatus.UNPAID) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Parcel is ${parcel.paymentStatus}, not awaiting payment`,
          );
        }
        if (parcel.status !== ParcelStatus.REGISTERED) {
          throw new AppError(
            AppErrorCode.INVALID_STATE_TRANSITION,
            `Parcel is ${parcel.status}, not awaiting payment`,
          );
        }
      }

      const operatorId = booking?.operatorId ?? parcel?.operatorId ?? '';
      if (!operatorId) {
        throw new AppError(AppErrorCode.VALIDATION_FAILED, 'A booking or parcel is required');
      }
      const amountMinor = booking ? booking.totalMinor : parcel!.chargeMinor;
      const paymentId = deps.newId();
      const reference = newPaymentReference();
      await assertUniquesFree(tx, [paymentRefUnique(reference, paymentId, operatorId)]);
      createUniques(tx, now, [paymentRefUnique(reference, paymentId, operatorId)]);

      const payment: PaymentDoc = {
        id: paymentId,
        paymentReference: reference,
        purpose: booking ? PaymentPurpose.BOOKING : PaymentPurpose.PARCEL,
        bookingId: booking?.id ?? null,
        parcelId: parcel?.id ?? null,
        method: PaymentMethod.MOBILE_MONEY,
        provider: input.provider,
        channel: booking?.channel ?? SalesChannel.ONLINE,
        amountMinor,
        currency: 'ZMW',
        status: PaymentStatus.INITIATED,
        payerMsisdn: input.payerMsisdn,
        initiatedByUid: ctx.actor.uid,
        cashierShiftId: booking?.cashierShiftId ?? parcel?.cashierShiftId ?? null,
        providerTransactionId: null,
        failureReason: null,
        expiresAt: instant(new Date(now.toMillis() + 15 * MINUTE_MS)),
        confirmedAt: null,
        confirmedVia: null,
        refundedMinor: 0,
        providerFeeMinor: 0,
        isMock: input.provider === 'MOCK',
        schemaVersion: 1,
        operatorId,
        createdAt: now,
        createdBy: ctx.actor.uid,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      } as unknown as PaymentDoc;
      tx.create(Collections.PAYMENTS, paymentId, asDoc(payment));
      auditEvent(tx, ctx, {
        action: 'payment.initiated',
        targetCollection: Collections.PAYMENTS,
        targetId: paymentId,
        operatorId,
        summary: `Payment ${reference} initiated for ${amountMinor} ngwee`,
      });
      return { payment, booking, parcel };
    },
    { idempotency: idem },
  );

  // Provider call happens outside the transaction: it is a network side effect.
  const provider = providerFor(prepared.payment.provider);
  let instruction: string | null;
  try {
    const result = await provider.charge({
      paymentReference: prepared.payment.paymentReference,
      amountMinor: prepared.payment.amountMinor,
      currency: 'ZMW',
      payerMsisdn: input.payerMsisdn,
      description: prepared.booking
        ? `Bus-It ${prepared.booking.bookingReference}`
        : `Bus-It parcel ${prepared.parcel!.trackingNumber}`,
    });
    instruction = result.instruction;
    await deps.store.runTransaction(async (tx) => {
      const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, prepared.payment.id);
      if (!current) return;
      tx.set(
        Collections.PAYMENTS,
        current.id,
        asDoc({
          ...current,
          status: result.status === 'PENDING' ? PaymentStatus.PENDING : current.status,
          providerTransactionId: result.providerTransactionId,
          failureReason: result.failureReason,
          updatedAt: nowOf(deps),
        }),
      );
    });
  } catch (err) {
    await deps.store.runTransaction(async (tx) => {
      const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, prepared.payment.id);
      if (!current) return;
      tx.set(
        Collections.PAYMENTS,
        current.id,
        asDoc({
          ...current,
          status: PaymentStatus.FAILED,
          failureReason: err instanceof Error ? err.message : 'Provider error',
          updatedAt: nowOf(deps),
        }),
      );
    });
    throw err;
  }

  const final = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, prepared.payment.id);
  return view(final ?? prepared.payment, instruction);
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
  const canRead = ctx.actor.permissions.has(Permission.PAYMENT_READ);
  if (!isOwner && !canRead) throw notFound('Payment');

  if (payment.status !== PaymentStatus.PENDING && payment.status !== PaymentStatus.INITIATED) {
    return view(payment);
  }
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
  });
  return view(updated);
}

// ---------------------------------------------------------------- refunds

export async function requestRefund(
  deps: Deps,
  ctx: ServiceCtx,
  input: RequestRefundInput,
): Promise<{ id: string }> {
  const now = nowOf(deps);
  return deps.store.runTransaction(
    async (tx) => {
      const payment = await tx.get<PaymentDoc>(Collections.PAYMENTS, input.paymentId);
      if (!payment) throw notFound('Payment');
      if (payment.status !== PaymentStatus.SUCCESSFUL) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          `Only a successful payment can be refunded (is ${payment.status})`,
        );
      }
      const amountMinor = input.amountMinor ?? payment.amountMinor;
      const already = payment.refundedMinor;
      if (addMinor(already, amountMinor) > payment.amountMinor) {
        throw new AppError(
          AppErrorCode.PAYMENT_AMOUNT_MISMATCH,
          'Refunds would exceed the amount paid',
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
        schemaVersion: 1,
        operatorId: payment.operatorId,
        createdAt: now,
        createdBy: ctx.actor.uid,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      } as unknown as RefundDoc;
      tx.create(Collections.REFUNDS, id, asDoc(refund));
      auditEvent(tx, ctx, {
        action: 'refund.requested',
        targetCollection: Collections.REFUNDS,
        targetId: id,
        operatorId: payment.operatorId,
        summary: `Refund of ${amountMinor} ngwee requested`,
      });
      return { id };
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

export async function decideRefund(
  deps: Deps,
  ctx: ServiceCtx,
  input: DecideRefundInput,
): Promise<{ id: string }> {
  const now = nowOf(deps);
  const refund = await deps.store.get<RefundDoc>(Collections.REFUNDS, input.refundId);
  if (!refund) throw notFound('Refund');
  if (refund.status !== RefundStatus.REQUESTED) {
    throw new AppError(
      AppErrorCode.INVALID_STATE_TRANSITION,
      `Refund is ${refund.status}, not awaiting a decision`,
    );
  }

  if (!input.approve) {
    await deps.store.runTransaction(async (tx) => {
      const current = await tx.get<RefundDoc>(Collections.REFUNDS, refund.id);
      if (!current) return;
      tx.set(
        Collections.REFUNDS,
        refund.id,
        asDoc({
          ...current,
          status: RefundStatus.REJECTED,
          approvedBy: ctx.actor.uid,
          approvedAt: now,
          failureReason: input.reason,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
      auditEvent(tx, ctx, {
        action: 'refund.rejected',
        targetCollection: Collections.REFUNDS,
        targetId: refund.id,
        operatorId: refund.operatorId,
        summary: `Refund rejected: ${input.reason}`,
      });
    });
    return { id: refund.id };
  }

  const payment = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, refund.paymentId);
  if (!payment) throw notFound('Payment');
  const provider = providerFor(payment.provider);
  const result = await provider.refund({
    paymentReference: payment.paymentReference,
    providerTransactionId: payment.providerTransactionId,
    amountMinor: refund.amountMinor,
    reason: refund.reason,
  });
  if (result.status === 'FAILED') {
    throw new AppError(
      AppErrorCode.PAYMENT_PROVIDER_ERROR,
      result.failureReason ?? 'Provider refund failed',
    );
  }

  await deps.store.runTransaction(async (tx) => {
    const current = await tx.get<RefundDoc>(Collections.REFUNDS, refund.id);
    const currentPayment = await tx.get<PaymentDoc>(Collections.PAYMENTS, payment.id);
    if (!current || !currentPayment) return;
    const refundedMinor = addMinor(currentPayment.refundedMinor, current.amountMinor);
    tx.set(
      Collections.REFUNDS,
      refund.id,
      asDoc({
        ...current,
        status: RefundStatus.COMPLETED,
        approvedBy: ctx.actor.uid,
        approvedAt: now,
        providerRefundId: result.providerRefundId,
        completedAt: now,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
    tx.set(
      Collections.PAYMENTS,
      payment.id,
      asDoc({
        ...currentPayment,
        refundedMinor,
        status:
          refundedMinor >= currentPayment.amountMinor
            ? PaymentStatus.REFUNDED
            : PaymentStatus.SUCCESSFUL,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
    const base: LedgerBase = {
      operatorId: current.operatorId,
      paymentId: payment.id,
      bookingId: current.bookingId,
      parcelId: current.parcelId,
      commissionRuleId: null,
      channel: currentPayment.channel,
      paymentMethod: currentPayment.method,
      businessDate: lusakaDateKey(now.toDate()),
      reversesEntryId: null,
      occurredAt: now,
      createdAt: now,
      createdBy: ctx.actor.uid,
      correlationId: ctx.audit.correlationId,
    };
    writeLedger(tx, deps, base, LedgerEntryType.REFUND, LedgerDirection.DEBIT, current.amountMinor);
    auditEvent(tx, ctx, {
      action: 'refund.completed',
      targetCollection: Collections.REFUNDS,
      targetId: refund.id,
      operatorId: current.operatorId,
      summary: `Refund of ${current.amountMinor} ngwee completed`,
    });
  });
  return { id: refund.id };
}

// ---------------------------------------------------------------- exceptions

export async function resolvePaymentException(
  deps: Deps,
  ctx: ServiceCtx,
  input: ResolvePaymentExceptionInput,
): Promise<{ id: string }> {
  const now = nowOf(deps);
  const booking = await deps.store.get<BookingDoc>(Collections.BOOKINGS, input.bookingId);
  if (!booking) throw notFound('Booking');
  if (booking.status !== BookingStatus.PAYMENT_EXCEPTION) {
    throw new AppError(
      AppErrorCode.INVALID_STATE_TRANSITION,
      `Booking is ${booking.status}, not in payment exception`,
    );
  }
  const id = deps.newId();
  await deps.store.runTransaction(async (tx) => {
    const current = await tx.get<BookingDoc>(Collections.BOOKINGS, booking.id);
    if (!current) return;
    if (input.resolution === 'REFUND') {
      assertTransition('booking', BOOKING_TRANSITIONS, current.status, BookingStatus.REFUNDED);
      tx.set(
        Collections.BOOKINGS,
        booking.id,
        asDoc({
          ...current,
          status: BookingStatus.REFUNDED,
          cancelReason: input.reason,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
    } else {
      assertTransition('booking', BOOKING_TRANSITIONS, current.status, BookingStatus.CONFIRMED);
      tx.set(
        Collections.BOOKINGS,
        booking.id,
        asDoc({
          ...current,
          status: BookingStatus.CONFIRMED,
          confirmedAt: now,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        }),
      );
    }
    auditEvent(tx, ctx, {
      action: 'payment.exception.resolved',
      targetCollection: Collections.BOOKINGS,
      targetId: booking.id,
      operatorId: booking.operatorId,
      summary: `Exception resolved as ${input.resolution}: ${input.reason}`,
    });
  });
  return { id };
}

// ---------------------------------------------------------------- dev-only mock driver

export async function mockCompletePayment(
  deps: Deps,
  ctx: ServiceCtx,
  input: MockCompletePaymentInput,
): Promise<PaymentStatusView> {
  // providerFor(MOCK) asserts not-production; this also covers a real provider id in dev.
  const payment = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, input.paymentId);
  if (!payment) throw notFound('Payment');
  providerFor(payment.provider);
  const updated = await applyVerifiedPaymentResult(deps, ctx, payment.id, {
    status: input.outcome === 'SUCCESS' ? 'SUCCESSFUL' : 'FAILED',
    providerTransactionId: payment.providerTransactionId,
    failureReason: input.outcome === 'FAILED' ? 'Simulated failure' : null,
    via: 'WEBHOOK',
  });
  return view(updated);
}

export { subtractMinor, canTicketTransition };
