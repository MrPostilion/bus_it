/**
 * Background jobs: expired-hold sweeper, seat recount, outbox retry policy and payment
 * reconciliation. Pure over the in-memory store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';

// The mock provider refuses production; the suite runs as the emulator.
process.env.FUNCTIONS_EMULATOR = 'true';
import {
  BookingStatus,
  Collections,
  OutboxStatus,
  PaymentStatus,
  SeatHoldStatus,
  SeatStatus,
  type BookingDoc,
  type OutboxEventDoc,
  type PaymentDoc,
  type SeatHoldDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import { recountTripSeats, sweepExpiredHolds } from '../src/modules/inventory/background.js';
import { reconcilePendingPayments } from '../src/modules/payments/background.js';
import { nextOutboxState, MAX_ATTEMPTS } from '../src/modules/notifications/background.js';
import { tripSeatsPath } from '../src/lib/paths.js';
import { instant } from '../src/lib/store.js';
import { makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedSeats, seedTrip } from './helpers/week2.js';

let env: TestEnv;
const NOW = instant(new Date('2026-03-01T09:00:00.000Z'));

const seedHold = (over: Partial<SeatHoldDoc> = {}): SeatHoldDoc => {
  const doc = {
    id: 'h1',
    operatorId: 'op1',
    tripId: 't1',
    holderUid: 'cust1',
    seatLabels: ['1A', '1B'],
    status: SeatHoldStatus.ACTIVE,
    expiresAt: instant(new Date('2026-03-01T08:50:00.000Z')),
    maxExpiresAt: instant(new Date('2026-03-01T08:55:00.000Z')),
    extended: false,
    bookingId: null,
    channel: 'ONLINE',
    createdAt: instant(new Date('2026-03-01T08:40:00.000Z')),
    releasedAt: null,
    updatedAt: instant(new Date('2026-03-01T08:40:00.000Z')),
    expiresAtTtl: null,
    ...over,
  } as unknown as SeatHoldDoc;
  env.store.seed(Collections.SEAT_HOLDS, doc.id, doc);
  return doc;
};

const seedBooking = (over: Partial<BookingDoc> = {}): BookingDoc => {
  const doc = {
    id: 'bk1',
    operatorId: 'op1',
    bookingReference: 'BK0001',
    tripId: 't1',
    status: BookingStatus.PENDING_PAYMENT,
    ...over,
  } as unknown as BookingDoc;
  env.store.seed(Collections.BOOKINGS, doc.id, doc);
  return doc;
};

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedTrip(env.store, 't1', 'op1');
  seedSeats(env.store, 't1', 'op1', ['1A', '1B', '1C']);
});

describe('sweepExpiredHolds', () => {
  it('expires a lapsed hold and frees its seats', async () => {
    seedHold();
    env.store.seed(tripSeatsPath('t1'), '1A', {
      ...(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), '1A') as object),
      status: SeatStatus.HELD,
      holdId: 'h1',
      holdExpiresAt: instant(new Date('2026-03-01T08:50:00.000Z')),
    });

    const out = await sweepExpiredHolds(env.store, NOW);

    expect(out.holdsExpired).toBe(1);
    expect(out.seatsReleased).toBe(1);
    expect(env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, 'h1')).toMatchObject({
      status: SeatHoldStatus.EXPIRED,
    });
    expect(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), '1A')).toMatchObject({
      status: SeatStatus.AVAILABLE,
      holdId: null,
    });
  });

  it('leaves a live hold alone', async () => {
    seedHold({ expiresAt: instant(new Date('2026-03-01T10:00:00.000Z')) });
    const out = await sweepExpiredHolds(env.store, NOW);
    expect(out.holdsExpired).toBe(0);
    expect(env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, 'h1')).toMatchObject({
      status: SeatHoldStatus.ACTIVE,
    });
  });

  it('expires the pending booking attached to the hold', async () => {
    seedHold({ bookingId: 'bk1' });
    seedBooking();
    const out = await sweepExpiredHolds(env.store, NOW);
    expect(out.bookingsExpired).toBe(1);
    expect(env.store.peek<BookingDoc>(Collections.BOOKINGS, 'bk1')).toMatchObject({
      status: BookingStatus.EXPIRED,
    });
  });

  it('does not touch a confirmed booking', async () => {
    seedHold({ bookingId: 'bk1' });
    seedBooking({ status: BookingStatus.CONFIRMED });
    const out = await sweepExpiredHolds(env.store, NOW);
    expect(out.bookingsExpired).toBe(0);
    expect(env.store.peek<BookingDoc>(Collections.BOOKINGS, 'bk1')).toMatchObject({
      status: BookingStatus.CONFIRMED,
    });
  });
});

describe('recountTripSeats', () => {
  it('writes available and booked counts from the seat docs', async () => {
    seedSeats(env.store, 't1', 'op1', ['1A', '1B', '1C', '1D']);
    env.store.seed(tripSeatsPath('t1'), '1A', {
      ...(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), '1A') as object),
      status: SeatStatus.BOOKED,
    });
    env.store.seed(tripSeatsPath('t1'), '1B', {
      ...(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), '1B') as object),
      status: SeatStatus.HELD,
    });

    await recountTripSeats(env.store, 't1');

    expect(env.store.peek<TripDoc>(Collections.TRIPS, 't1')).toMatchObject({
      seatsAvailable: 2,
      seatsBooked: 1,
    });
  });
});

describe('nextOutboxState', () => {
  it('marks a delivered event PROCESSED', () => {
    expect(nextOutboxState({ attempts: 0 }, null)).toEqual({
      status: OutboxStatus.PROCESSED,
      attempts: 1,
      error: null,
    });
  });

  it('retries a failed event until the attempt cap', () => {
    expect(nextOutboxState({ attempts: 0 }, 'boom')).toMatchObject({
      status: OutboxStatus.PENDING,
      attempts: 1,
    });
    expect(nextOutboxState({ attempts: MAX_ATTEMPTS - 1 }, 'boom')).toMatchObject({
      status: OutboxStatus.FAILED,
      attempts: MAX_ATTEMPTS,
    });
  });
});

describe('reconcilePendingPayments', () => {
  const seedPayment = (over: Partial<PaymentDoc> = {}): PaymentDoc => {
    const doc = {
      id: 'pay1',
      operatorId: 'op1',
      paymentReference: 'PAY0001',
      purpose: 'BOOKING',
      bookingId: 'bk1',
      parcelId: null,
      method: 'MOBILE_MONEY',
      provider: 'MOCK',
      channel: 'ONLINE',
      amountMinor: 25_000,
      currency: 'ZMW',
      status: PaymentStatus.PENDING,
      payerMsisdn: '+260970000001',
      initiatedByUid: 'cust1',
      cashierShiftId: null,
      providerTransactionId: null,
      failureReason: null,
      expiresAt: instant(new Date('2026-03-01T08:55:00.000Z')),
      confirmedAt: null,
      confirmedVia: null,
      refundedMinor: 0,
      providerFeeMinor: 0,
      isMock: false,
      createdAt: instant(new Date('2026-03-01T08:40:00.000Z')),
      ...over,
    } as unknown as PaymentDoc;
    env.store.seed(Collections.PAYMENTS, doc.id, doc);
    return doc;
  };

  it('skips mock payments', async () => {
    seedPayment({ isMock: true });
    const out = await reconcilePendingPayments({
      store: env.store,
      now: NOW,
      apply: async () => undefined,
    });
    expect(out.polled).toBe(0);
  });

  it('skips payments inside the grace window', async () => {
    seedPayment({ createdAt: instant(new Date('2026-03-01T08:59:50.000Z')) });
    const out = await reconcilePendingPayments({
      store: env.store,
      now: NOW,
      apply: async () => undefined,
    });
    expect(out.polled).toBe(0);
  });

  it('expires a pending payment past its window', async () => {
    seedPayment();
    const out = await reconcilePendingPayments({
      store: env.store,
      now: NOW,
      apply: async () => undefined,
    });
    expect(out.expired).toBe(1);
    expect(env.store.peek<PaymentDoc>(Collections.PAYMENTS, 'pay1')).toMatchObject({
      status: PaymentStatus.EXPIRED,
    });
  });
});

describe('outbox events written by the sweeper', () => {
  it('appends a BOOKING_CANCELLED event with a HOLD_EXPIRED reason', async () => {
    seedHold({ bookingId: 'bk1' });
    seedBooking();
    await sweepExpiredHolds(env.store, NOW);
    const events = env.store.all<OutboxEventDoc>(Collections.OUTBOX_EVENTS);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'BOOKING_CANCELLED',
      status: OutboxStatus.PENDING,
      payload: { reason: 'HOLD_EXPIRED' },
    });
  });
});
