/**
 * Bookings module service: online bookings from a hold, counter (cash / mobile money) sales,
 * reads, lookup by reference and cancellation.
 *
 * Seats are only ever mutated inside the transaction that also writes the booking, and the
 * seat docs remain authoritative (docs/adr/0003). Counter cash sales require an OPEN cashier
 * shift and increment its counters in the same transaction.
 */
import type {
  cancelBookingInput,
  createCounterBookingInput,
  getBookingInput,
  listBookingsInput,
  lookupBookingInput,
} from '@bus-it/shared';
import {
  addMinor,
  AppErrorCode,
  assertTransition,
  BOOKING_TRANSITIONS,
  calculateCommission,
  Collections,
  GLOBAL_SCOPE,
  lusakaDateKey,
  multiplyMinor,
  OutboxEventType,
  PaymentMethod,
  PaymentProviderId,
  PaymentPurpose,
  PaymentStatus,
  Permission,
  RefundStatus,
  SalesChannel,
  SEAT_HOLD_MAX_TOTAL_MINUTES,
  SEAT_HOLD_MINUTES,
  SEAT_HOLD_TRANSITIONS,
  SeatHoldStatus,
  SeatStatus,
  subtractMinor,
  TicketStatus,
  UniqueKeyKind,
  canTicketTransition,
  type BookingDoc,
  type CashierShiftDoc,
  type CommissionRuleDoc,
  type CreateBookingInput,
  type LedgerEntryDoc,
  type PassengerInfo,
  type PaymentDoc,
  type RefundDoc,
  type SeatHoldDoc,
  type TicketDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { newBookingReference, newPaymentReference, newTicketNumber } from '../../lib/ids.js';
import { writeOutbox } from '../../lib/outbox.js';
import { tripSeatsPath } from '../../lib/paths.js';
import {
  assertOperatorActive,
  assertUniquesFree,
  audit,
  createUniques,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import { instant, type Filter, type Instant, type Tx } from '../../lib/store.js';
import { assertAllAvailable, loadBookableTrip, loadSeats } from '../inventory/service.js';
import { assertBookable, assertJourney, fareFor, toIso } from '../trips/service.js';

const MINUTE_MS = 60_000;
const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Parsed callable inputs (defaults applied) for the schemas without an exported type alias. */
type CancelBookingInput = z.infer<typeof cancelBookingInput>;
type CreateCounterBookingInput = z.infer<typeof createCounterBookingInput>;
type GetBookingInput = z.infer<typeof getBookingInput>;
type ListBookingsInput = z.infer<typeof listBookingsInput>;
type LookupBookingInput = z.infer<typeof lookupBookingInput>;

export interface BookingSummary {
  bookingId: string;
  bookingReference: string;
  status: BookingDoc['status'];
  totalMinor: number;
  bookingFeeMinor: number;
  currency: 'ZMW';
  expiresAt: string;
  ticketIds: string[];
}

export const summaryOf = (booking: BookingDoc): BookingSummary => ({
  bookingId: booking.id,
  bookingReference: booking.bookingReference,
  status: booking.status,
  totalMinor: booking.totalMinor,
  bookingFeeMinor: booking.bookingFeeMinor,
  currency: 'ZMW',
  expiresAt: toIso(booking.expiresAt),
  ticketIds: [...booking.ticketIds],
});

const bookingReferenceUnique = (bookingId: string, reference: string): UniqueSpec => ({
  kind: UniqueKeyKind.BOOKING_REFERENCE,
  scope: GLOBAL_SCOPE,
  value: reference,
  ownerCollection: Collections.BOOKINGS,
  ownerId: bookingId,
  operatorId: null,
  conflict: AppErrorCode.ALREADY_EXISTS,
  label: 'Booking reference',
});

const ticketNumberUnique = (operatorId: string, ticketId: string, number: string): UniqueSpec => ({
  kind: UniqueKeyKind.TICKET_NUMBER,
  scope: GLOBAL_SCOPE,
  value: number,
  ownerCollection: Collections.TICKETS,
  ownerId: ticketId,
  operatorId,
  conflict: AppErrorCode.ALREADY_EXISTS,
  label: 'Ticket number',
});

/** Booking fee charged to the customer, from the operator's active commission rule. */
export async function loadCommissionRule(
  tx: Tx,
  operatorId: string,
): Promise<CommissionRuleDoc | null> {
  const operator = await loadOperator(tx, operatorId);
  if (!operator.activeCommissionRuleId) return null;
  return tx.get<CommissionRuleDoc>(Collections.COMMISSION_RULES, operator.activeCommissionRuleId);
}

export const bookingFeeOf = (rule: CommissionRuleDoc | null): number =>
  rule && rule.bookingFeeBorneBy === 'CUSTOMER' ? rule.bookingFeeMinor : 0;

/** Caller may read the booking: owner, same-operator staff with booking:read, or platform. */
export function assertCanReadBooking(ctx: ServiceCtx, booking: BookingDoc): void {
  const { actor } = ctx;
  if (actor.isPlatform) return;
  if (booking.customerUid !== null && booking.customerUid === actor.uid) return;
  if (
    actor.operatorId !== null &&
    actor.operatorId === booking.operatorId &&
    actor.permissions.has(Permission.BOOKING_READ)
  ) {
    return;
  }
  throw notFound('Booking');
}

// ---------------------------------------------------------------- bookings-createBooking

export async function createBooking(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateBookingInput,
): Promise<BookingSummary> {
  const { actor } = ctx;
  const bookingId = deps.newId();
  const bookingReference = newBookingReference();

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const hold = await tx.get<SeatHoldDoc>(Collections.SEAT_HOLDS, input.holdId);
      if (!hold || hold.holderUid !== actor.uid) throw notFound('Seat hold');
      if (hold.status !== SeatHoldStatus.ACTIVE || hold.expiresAt.toMillis() <= now.toMillis()) {
        throw new AppError(AppErrorCode.HOLD_EXPIRED, 'The seat hold has expired');
      }

      const heldLabels = [...hold.seatLabels].sort();
      const requested = input.passengers.map((p) => p.seatLabel).sort();
      if (
        heldLabels.length !== requested.length ||
        heldLabels.some((label, i) => label !== requested[i])
      ) {
        throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Passengers must match the seats held', {
          seatLabels: heldLabels,
        });
      }
      if (!actor.verifiedPhone || actor.verifiedPhone !== input.contact.phoneE164) {
        throw new AppError(
          AppErrorCode.PHONE_NOT_VERIFIED,
          'Contact phone must be your verified phone number',
        );
      }

      const { trip, operator } = await loadBookableTrip(tx, hold.tripId);
      assertBookable(trip, now, {
        channel: SalesChannel.ONLINE,
        counterCloseMinutes: operator.settings.counterBookingCloseMinutes,
      });
      const { from, to } = assertJourney(trip, hold.boardingStopId, hold.alightingStopId);
      const fareMinorPerSeat = fareFor(trip, hold.boardingStopId, hold.alightingStopId);

      const seats = await loadSeats(tx, trip.id, hold.seatLabels);
      for (const label of hold.seatLabels) {
        const seat = seats.get(label);
        if (!seat || seat.status !== SeatStatus.HELD || seat.holdId !== hold.id) {
          throw new AppError(AppErrorCode.HOLD_EXPIRED, 'The seat hold is no longer valid', {
            seats: [label],
          });
        }
      }
      const bookingFeeMinor = bookingFeeOf(await loadCommissionRule(tx, trip.operatorId));
      const subtotalMinor = multiplyMinor(fareMinorPerSeat, input.passengers.length);
      const totalMinor = addMinor(subtotalMinor, bookingFeeMinor);

      const uniques = [bookingReferenceUnique(bookingId, bookingReference)];
      await assertUniquesFree(tx, uniques);

      const passengers: PassengerInfo[] = input.passengers.map((p) => ({
        seatLabel: p.seatLabel,
        fullName: p.fullName,
        phoneE164: p.phoneE164,
        isChild: p.isChild,
      }));
      const booking: BookingDoc = {
        id: bookingId,
        operatorId: trip.operatorId,
        bookingReference,
        tripId: trip.id,
        holdId: hold.id,
        channel: SalesChannel.ONLINE,
        customerUid: actor.uid,
        agentUid: null,
        cashierShiftId: null,
        contact: { ...input.contact },
        passengers,
        boardingStopId: hold.boardingStopId,
        alightingStopId: hold.alightingStopId,
        fromCityId: from.cityId,
        toCityId: to.cityId,
        departureAt: trip.departureAt,
        fareMinorPerSeat,
        subtotalMinor,
        bookingFeeMinor,
        totalMinor,
        currency: 'ZMW',
        status: 'PENDING_PAYMENT',
        paymentId: null,
        ticketIds: [],
        commissionRuleId: operator.activeCommissionRuleId,
        expiresAt: hold.expiresAt,
        confirmedAt: null,
        cancelledAt: null,
        cancelReason: null,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };

      tx.create(Collections.BOOKINGS, bookingId, asDoc(booking));
      createUniques(tx, now, uniques);
      assertTransition('seatHold', SEAT_HOLD_TRANSITIONS, hold.status, SeatHoldStatus.CONVERTED);
      tx.update(Collections.SEAT_HOLDS, hold.id, {
        status: SeatHoldStatus.CONVERTED,
        bookingId,
        releasedAt: now,
        releaseReason: 'CONVERTED',
      });
      const path = tripSeatsPath(trip.id);
      for (const label of hold.seatLabels) {
        const seat = seats.get(label);
        if (!seat) continue;
        tx.update(path, label, {
          bookingId,
          version: seat.version + 1,
          updatedAt: now,
        });
      }
      return summaryOf(booking);
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'bookings-createBooking',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- bookings-createCounterBooking

export interface CounterBookingResult extends BookingSummary {
  paymentId: string;
  changeDueMinor: number | null;
}

export async function createCounterBooking(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateCounterBookingInput,
): Promise<CounterBookingResult> {
  const { actor } = ctx;
  const scope = requireTenant(actor);
  const bookingId = deps.newId();
  const holdId = deps.newId();
  const paymentId = deps.newId();
  const bookingReference = newBookingReference();
  const ticketIds = input.passengers.map(() => deps.newId());
  const ticketNumbers = input.passengers.map(() => newTicketNumber());

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const operator = await loadOperator(tx, scope.operatorId);
      assertOperatorActive(operator);

      const shifts = await tx.query<CashierShiftDoc>(Collections.CASHIER_SHIFTS, [
        { field: 'agentUid', op: '==', value: actor.uid },
        { field: 'status', op: '==', value: 'OPEN' },
      ]);
      const shift = shifts.find((s) => s.operatorId === scope.operatorId) ?? null;
      if (!shift) {
        throw new AppError(
          AppErrorCode.SHIFT_NOT_OPEN,
          'Open a cashier shift before taking counter sales',
        );
      }

      const trip = await getTenantDoc<TripDoc>(
        tx,
        Collections.TRIPS,
        input.tripId,
        scope.operatorId,
        'Trip',
      );
      assertBookable(trip, now, {
        channel: SalesChannel.COUNTER,
        counterCloseMinutes: operator.settings.counterBookingCloseMinutes,
      });
      const { from, to } = assertJourney(trip, input.boardingStopId, input.alightingStopId);
      const fareMinorPerSeat = fareFor(trip, input.boardingStopId, input.alightingStopId);
      const seatLabels = input.passengers.map((p) => p.seatLabel);

      const seats = await loadSeats(tx, trip.id, seatLabels);
      assertAllAvailable(seats, seatLabels, now.toMillis());

      const rule = await loadCommissionRule(tx, trip.operatorId);
      const bookingFeeMinor = bookingFeeOf(rule);
      const subtotalMinor = multiplyMinor(fareMinorPerSeat, input.passengers.length);
      const totalMinor = addMinor(subtotalMinor, bookingFeeMinor);

      const isCash = input.paymentMethod === PaymentMethod.CASH;
      let changeDueMinor: number | null = null;
      if (isCash && input.cashTenderedMinor !== undefined) {
        if (input.cashTenderedMinor < totalMinor) {
          throw new AppError(
            AppErrorCode.PAYMENT_AMOUNT_MISMATCH,
            'Cash tendered is less than the booking total',
            { totalMinor, cashTenderedMinor: input.cashTenderedMinor },
          );
        }
        changeDueMinor = subtractMinor(input.cashTenderedMinor, totalMinor);
      }
      if (!isCash && !input.provider) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'provider is required for mobile money sales',
          undefined,
          { provider: ['Required when paymentMethod is MOBILE_MONEY'] },
        );
      }
      if (!isCash && input.provider === PaymentProviderId.CASH_COUNTER) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'CASH_COUNTER is not a mobile money provider',
          undefined,
          { provider: ['Invalid for MOBILE_MONEY'] },
        );
      }

      const uniques = [
        bookingReferenceUnique(bookingId, bookingReference),
        ...ticketIds.map((id, i) =>
          ticketNumberUnique(trip.operatorId, id, ticketNumbers[i] ?? ''),
        ),
      ];
      await assertUniquesFree(tx, uniques);

      const passengers: PassengerInfo[] = input.passengers.map((p) => ({
        seatLabel: p.seatLabel,
        fullName: p.fullName,
        phoneE164: p.phoneE164,
        isChild: p.isChild,
      }));
      const expiresAt = instant(new Date(now.toMillis() + SEAT_HOLD_MINUTES * MINUTE_MS));
      const booking: BookingDoc = {
        id: bookingId,
        operatorId: trip.operatorId,
        bookingReference,
        tripId: trip.id,
        holdId,
        channel: SalesChannel.COUNTER,
        customerUid: null,
        agentUid: actor.uid,
        cashierShiftId: shift.id,
        contact: { ...input.contact },
        passengers,
        boardingStopId: input.boardingStopId,
        alightingStopId: input.alightingStopId,
        fromCityId: from.cityId,
        toCityId: to.cityId,
        departureAt: trip.departureAt,
        fareMinorPerSeat,
        subtotalMinor,
        bookingFeeMinor,
        totalMinor,
        currency: 'ZMW',
        status: isCash ? 'CONFIRMED' : 'PENDING_PAYMENT',
        paymentId,
        ticketIds: isCash ? [...ticketIds] : [],
        commissionRuleId: operator.activeCommissionRuleId,
        expiresAt,
        confirmedAt: isCash ? now : null,
        cancelledAt: null,
        cancelReason: null,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };

      const hold: SeatHoldDoc = {
        id: holdId,
        operatorId: trip.operatorId,
        tripId: trip.id,
        holderUid: actor.uid,
        channel: SalesChannel.COUNTER,
        seatLabels,
        boardingStopId: input.boardingStopId,
        alightingStopId: input.alightingStopId,
        status: isCash ? SeatHoldStatus.CONVERTED : SeatHoldStatus.ACTIVE,
        createdAt: now,
        expiresAt,
        maxExpiresAt: instant(new Date(now.toMillis() + SEAT_HOLD_MAX_TOTAL_MINUTES * MINUTE_MS)),
        extended: false,
        bookingId,
        releasedAt: isCash ? now : null,
        releaseReason: isCash ? 'CONVERTED' : null,
        ttlAt: instant(new Date(now.toMillis() + 30 * 24 * 60 * MINUTE_MS)),
      };

      const payment: PaymentDoc = {
        id: paymentId,
        operatorId: trip.operatorId,
        paymentReference: newPaymentReference(),
        purpose: PaymentPurpose.BOOKING,
        bookingId,
        parcelId: null,
        method: input.paymentMethod,
        provider: isCash ? PaymentProviderId.CASH_COUNTER : (input.provider as PaymentProviderId),
        channel: SalesChannel.COUNTER,
        amountMinor: totalMinor,
        currency: 'ZMW',
        status: isCash ? PaymentStatus.SUCCESSFUL : PaymentStatus.INITIATED,
        payerMsisdn: input.payerMsisdn ?? input.contact.phoneE164,
        initiatedByUid: actor.uid,
        cashierShiftId: shift.id,
        providerTransactionId: null,
        failureReason: null,
        expiresAt,
        confirmedAt: isCash ? now : null,
        confirmedVia: isCash ? 'COUNTER_CASH' : null,
        refundedMinor: 0,
        providerFeeMinor: 0,
        isMock: false,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };

      tx.create(Collections.BOOKINGS, bookingId, asDoc(booking));
      tx.create(Collections.SEAT_HOLDS, holdId, asDoc(hold));
      tx.create(Collections.PAYMENTS, paymentId, asDoc(payment));
      createUniques(tx, now, uniques);

      const path = tripSeatsPath(trip.id);
      if (isCash) {
        for (let i = 0; i < seatLabels.length; i += 1) {
          const label = seatLabels[i];
          const seat = label ? seats.get(label) : undefined;
          if (!seat || !label) continue;
          tx.update(path, label, {
            status: SeatStatus.BOOKED,
            holdId: null,
            holdExpiresAt: null,
            bookingId,
            ticketId: ticketIds[i] ?? null,
            version: seat.version + 1,
            updatedAt: now,
          });
        }
        for (let i = 0; i < ticketIds.length; i += 1) {
          const ticketId = ticketIds[i];
          const passenger = passengers[i];
          const label = seatLabels[i];
          if (!ticketId || !passenger || !label) continue;
          const ticket: TicketDoc = {
            id: ticketId,
            operatorId: trip.operatorId,
            ticketNumber: ticketNumbers[i] ?? '',
            bookingId,
            bookingReference,
            operatorName: operator.name,
            tripId: trip.id,
            customerUid: null,
            contactPhoneE164: input.contact.phoneE164,
            passengerName: passenger.fullName,
            seatLabel: label,
            fromCityName: from.cityName,
            toCityName: to.cityName,
            boardingStopId: from.stopId,
            boardingStationName: from.stationName,
            alightingStopId: to.stopId,
            departureAt: trip.departureAt,
            busRegistration: trip.busRegistration,
            amountPaidMinor: fareMinorPerSeat,
            currency: 'ZMW',
            status: TicketStatus.ISSUED,
            // QR signing lands with the ticketing module (Week 3, docs/adr/0008); a ticket
            // without a signed token cannot be boarded.
            qrToken: '',
            qrKid: '',
            boardedAt: null,
            boardingEventId: null,
            reprintCount: 0,
            lastPrintedAt: null,
            schemaVersion: 1,
            createdAt: now,
            createdBy: actor.uid,
            updatedAt: now,
            updatedBy: actor.uid,
          };
          tx.create(Collections.TICKETS, ticketId, asDoc(ticket));
        }
        tx.update(Collections.CASHIER_SHIFTS, shift.id, {
          cashSalesMinor: addMinor(shift.cashSalesMinor, totalMinor),
          ticketsSold: shift.ticketsSold + ticketIds.length,
          updatedAt: now,
          updatedBy: actor.uid,
        });
        writeCashLedger(tx, deps, ctx, {
          now,
          operatorId: trip.operatorId,
          bookingId,
          paymentId,
          totalMinor,
          subtotalMinor,
          bookingFeeMinor,
          commissionRuleId: rule?.id ?? null,
          rule,
        });
      } else {
        for (const label of seatLabels) {
          const seat = seats.get(label);
          if (!seat) continue;
          tx.update(path, label, {
            status: SeatStatus.HELD,
            holdId,
            holdExpiresAt: expiresAt,
            bookingId,
            version: seat.version + 1,
            updatedAt: now,
          });
        }
      }

      audit(tx, ctx, {
        action: 'bookings.createCounterBooking',
        resourceType: 'booking',
        resourceId: bookingId,
        operatorId: scope.operatorId,
        crossTenant: scope.crossTenant,
        after: {
          bookingReference,
          tripId: trip.id,
          seatLabels,
          totalMinor,
          paymentMethod: input.paymentMethod,
          shiftId: shift.id,
        },
      });
      return {
        ...summaryOf(booking),
        paymentId,
        changeDueMinor,
      };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'bookings-createCounterBooking',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

interface CashLedgerInput {
  now: Instant;
  operatorId: string;
  bookingId: string;
  paymentId: string;
  totalMinor: number;
  subtotalMinor: number;
  bookingFeeMinor: number;
  commissionRuleId: string | null;
  rule: CommissionRuleDoc | null;
}

/** Append-only ledger entries for a counter cash sale (docs/adr/0007). */
function writeCashLedger(tx: Tx, deps: Deps, ctx: ServiceCtx, input: CashLedgerInput): void {
  const businessDate = lusakaDateKey(input.now.toDate());
  const base = {
    operatorId: input.operatorId,
    currency: 'ZMW' as const,
    sourceType: 'PAYMENT' as const,
    sourceId: input.paymentId,
    paymentId: input.paymentId,
    bookingId: input.bookingId,
    parcelId: null,
    commissionRuleId: input.commissionRuleId,
    channel: SalesChannel.COUNTER,
    paymentMethod: PaymentMethod.CASH,
    businessDate,
    reversesEntryId: null,
    occurredAt: input.now,
    createdAt: input.now,
    createdBy: ctx.actor.uid,
    correlationId: ctx.audit.correlationId,
  };
  const entry = (
    entryType: LedgerEntryDoc['entryType'],
    direction: LedgerEntryDoc['direction'],
    amountMinor: number,
  ): void => {
    if (amountMinor <= 0) return;
    const doc: LedgerEntryDoc = {
      id: deps.newId(),
      entryType,
      direction,
      amountMinor,
      ...base,
    };
    tx.create(Collections.LEDGER_ENTRIES, doc.id, asDoc(doc));
  };

  entry('GROSS_RECEIPT', 'CREDIT', input.totalMinor);
  entry('BOOKING_FEE', 'CREDIT', input.bookingFeeMinor);
  if (input.rule) {
    const commission = calculateCommission({
      grossMinor: input.subtotalMinor,
      percentBp: input.rule.ticketPercentBp,
      exempt: input.rule.exempt,
    });
    entry('PLATFORM_COMMISSION', 'DEBIT', commission.commissionMinor);
    entry('OPERATOR_NET', 'CREDIT', commission.operatorNetMinor);
  }
}

// ---------------------------------------------------------------- reads

export async function getBooking(
  deps: Deps,
  ctx: ServiceCtx,
  input: GetBookingInput,
): Promise<BookingSummary> {
  const booking = await deps.store.get<BookingDoc>(Collections.BOOKINGS, input.bookingId);
  if (!booking) throw notFound('Booking');
  assertCanReadBooking(ctx, booking);
  return summaryOf(booking);
}

export async function lookupBooking(
  deps: Deps,
  ctx: ServiceCtx,
  input: LookupBookingInput,
): Promise<BookingSummary> {
  const { actor } = ctx;
  const found = await deps.store.query<BookingDoc>(Collections.BOOKINGS, [
    { field: 'bookingReference', op: '==', value: input.bookingReference },
  ]);
  const booking = found[0];
  if (!booking) throw notFound('Booking');
  if (!actor.verifiedPhone || actor.verifiedPhone !== booking.contact.phoneE164) {
    throw new AppError(
      AppErrorCode.PHONE_NOT_VERIFIED,
      'Sign in with the phone number used for this booking',
    );
  }
  return summaryOf(booking);
}

export async function listBookings(
  deps: Deps,
  ctx: ServiceCtx,
  input: ListBookingsInput,
): Promise<{ items: BookingSummary[]; page: { nextCursor: string | null } }> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const filters: Filter[] = [{ field: 'operatorId', op: '==', value: scope.operatorId }];
  if (input.tripId) filters.push({ field: 'tripId', op: '==', value: input.tripId });
  if (input.status) filters.push({ field: 'status', op: '==', value: input.status });
  if (input.fromDate) {
    filters.push({
      field: 'createdAt',
      op: '>=',
      value: instant(new Date(`${input.fromDate}T00:00:00+02:00`)),
    });
  }
  if (input.toDate) {
    filters.push({
      field: 'createdAt',
      op: '<=',
      value: instant(new Date(`${input.toDate}T23:59:59.999+02:00`)),
    });
  }

  const rows = await deps.store.query<BookingDoc>(Collections.BOOKINGS, filters);
  const sorted = [...rows].sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
  const start = input.cursor ? sorted.findIndex((b) => b.id === input.cursor) + 1 : 0;
  const slice = sorted.slice(start, start + input.pageSize);
  const nextCursor =
    start + input.pageSize < sorted.length ? (slice[slice.length - 1]?.id ?? null) : null;
  return { items: slice.map(summaryOf), page: { nextCursor } };
}

// ---------------------------------------------------------------- bookings-cancelBooking

export async function cancelBooking(
  deps: Deps,
  ctx: ServiceCtx,
  input: CancelBookingInput,
): Promise<BookingSummary> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const booking = await getTenantDoc<BookingDoc>(
      tx,
      Collections.BOOKINGS,
      input.bookingId,
      scope.operatorId,
      'Booking',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    if (booking.status === 'CANCELLED') return summaryOf(booking);
    assertTransition('booking', BOOKING_TRANSITIONS, booking.status, 'CANCELLED');

    const seats = await tx.query<TripSeatDoc>(tripSeatsPath(booking.tripId), []);
    const tickets = await tx.query<TicketDoc>(Collections.TICKETS, [
      { field: 'bookingId', op: '==', value: booking.id },
    ]);
    const payment = booking.paymentId
      ? await tx.get<PaymentDoc>(Collections.PAYMENTS, booking.paymentId)
      : null;

    tx.update(Collections.BOOKINGS, booking.id, {
      status: 'CANCELLED',
      cancelledAt: now,
      cancelReason: input.reason,
      updatedAt: now,
      updatedBy: actor.uid,
    });

    const path = tripSeatsPath(booking.tripId);
    for (const seat of seats) {
      if (seat.bookingId !== booking.id) continue;
      tx.update(path, seat.seatLabel, {
        status: SeatStatus.AVAILABLE,
        holdId: null,
        holdExpiresAt: null,
        bookingId: null,
        ticketId: null,
        version: seat.version + 1,
        updatedAt: now,
      });
    }
    for (const ticket of tickets) {
      if (!canTicketTransition(ticket.status, TicketStatus.CANCELLED)) continue;
      tx.update(Collections.TICKETS, ticket.id, {
        status: TicketStatus.CANCELLED,
        updatedAt: now,
        updatedBy: actor.uid,
      });
    }

    if (input.requestRefund && payment && payment.status === PaymentStatus.SUCCESSFUL) {
      const refundId = deps.newId();
      const refund: RefundDoc = {
        id: refundId,
        operatorId: booking.operatorId,
        paymentId: payment.id,
        bookingId: booking.id,
        parcelId: null,
        amountMinor: subtractMinor(payment.amountMinor, payment.refundedMinor),
        currency: 'ZMW',
        reason: input.reason,
        status: RefundStatus.REQUESTED,
        requestedBy: actor.uid,
        approvedBy: null,
        approvedAt: null,
        providerRefundId: null,
        completedAt: null,
        failureReason: null,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };
      tx.create(Collections.REFUNDS, refundId, asDoc(refund));
    }

    writeOutbox(tx, now, deps.newId(), {
      type: OutboxEventType.BOOKING_CANCELLED,
      operatorId: booking.operatorId,
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload: { reason: input.reason, requestRefund: input.requestRefund },
      correlationId: ctx.audit.correlationId,
    });
    audit(tx, ctx, {
      action: 'bookings.cancelBooking',
      resourceType: 'booking',
      resourceId: booking.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: booking.status },
      after: { status: 'CANCELLED' },
      reason: input.reason,
    });
    return summaryOf({
      ...booking,
      status: 'CANCELLED',
      cancelledAt: now,
      cancelReason: input.reason,
      updatedAt: now,
      updatedBy: actor.uid,
    });
  });
}
