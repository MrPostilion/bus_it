import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  Role,
  SeatStatus,
  type BookingDoc,
  type CashierShiftDoc,
  type SeatHoldDoc,
  type TicketDoc,
} from '@bus-it/shared';
import * as bookings from '../src/modules/bookings/service.js';
import { tripSeatsPath } from '../src/lib/paths.js';
import { Instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, T0, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedSeats, seedTrip } from './helpers/week2.js';

const PHONE = '+260971234567';
let env: TestEnv;

const customer = (uid = 'cust1') => {
  const ctx = actor(Role.CUSTOMER, null, uid);
  return { ...ctx, actor: { ...ctx.actor, verifiedPhone: PHONE } };
};
const agent = () => actor(Role.TICKET_AGENT, 'op1', 'agent1');
const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1', 'admin-op1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin-op2');

const now = () => new Instant(Date.parse(T0));
const later = (minutes: number) => new Instant(Date.parse(T0) + minutes * 60_000);

function seedHold(over: Partial<SeatHoldDoc> = {}): SeatHoldDoc {
  const doc: SeatHoldDoc = {
    id: 'h1',
    operatorId: 'op1',
    tripId: 't1',
    holderUid: 'cust1',
    channel: 'ONLINE',
    seatLabels: ['1A', '1B'],
    boardingStopId: 's1',
    alightingStopId: 's3',
    status: 'ACTIVE',
    createdAt: now(),
    expiresAt: later(10),
    maxExpiresAt: later(15),
    extended: false,
    bookingId: null,
    releasedAt: null,
    releaseReason: null,
    ttlAt: later(60 * 24 * 30),
    ...over,
  };
  env.store.seed(Collections.SEAT_HOLDS, doc.id, doc);
  for (const label of doc.seatLabels) {
    const seat = env.store.peek(tripSeatsPath(doc.tripId), label) as Record<string, unknown> | null;
    if (!seat) continue;
    env.store.seed(tripSeatsPath(doc.tripId), label, {
      ...seat,
      status: SeatStatus.HELD,
      holdId: doc.id,
      holdExpiresAt: doc.expiresAt,
    });
  }
  return doc;
}

function seedShift(over: Partial<CashierShiftDoc> = {}): CashierShiftDoc {
  const doc: CashierShiftDoc = {
    id: 'sh1',
    operatorId: 'op1',
    agentUid: 'agent1',
    stationId: 'st-lusaka',
    status: 'OPEN',
    openedAt: now(),
    closedAt: null,
    openingFloatMinor: 50_000,
    cashSalesMinor: 0,
    mobileMoneySalesMinor: 0,
    ticketsSold: 0,
    parcelsRegistered: 0,
    declaredCashMinor: null,
    varianceMinor: null,
    reconciledBy: null,
    reconciledAt: null,
    notes: null,
    schemaVersion: 1,
    createdAt: now(),
    createdBy: 'agent1',
    updatedAt: now(),
    updatedBy: 'agent1',
    ...over,
  };
  env.store.seed(Collections.CASHIER_SHIFTS, doc.id, doc);
  return doc;
}

const bookingInput = (over: Record<string, unknown> = {}) => ({
  holdId: 'h1',
  passengers: [
    { seatLabel: '1A', fullName: 'Ada Banda', phoneE164: null, isChild: false },
    { seatLabel: '1B', fullName: 'Bwalya Banda', phoneE164: null, isChild: false },
  ],
  contact: { name: 'Ada Banda', phoneE164: PHONE, email: null },
  idempotencyKey: crypto.randomUUID(),
  ...over,
});

const counterInput = (over: Record<string, unknown> = {}) => ({
  tripId: 't1',
  boardingStopId: 's1',
  alightingStopId: 's3',
  passengers: [
    { seatLabel: '1A', fullName: 'Ada Banda', phoneE164: null, isChild: false },
    { seatLabel: '1B', fullName: 'Bwalya Banda', phoneE164: null, isChild: false },
  ],
  contact: { name: 'Ada Banda', phoneE164: PHONE, email: null },
  paymentMethod: 'CASH' as const,
  idempotencyKey: crypto.randomUUID(),
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedTrip(env.store, 't1', 'op1');
  seedSeats(env.store, 't1', 'op1', ['1A', '1B', '1C', '1D']);
});

describe('bookings-createBooking', () => {
  it('creates a PENDING_PAYMENT booking from a hold and writes the reference key', async () => {
    seedHold();
    const out = await bookings.createBooking(env.deps, customer(), bookingInput());
    expect(out).toMatchObject({ status: 'PENDING_PAYMENT', totalMinor: 50_000, ticketIds: [] });
    expect(out.bookingReference).toMatch(/^BK/);
    const doc = env.store.peek<BookingDoc>(Collections.BOOKINGS, out.bookingId)!;
    expect(doc).toMatchObject({ channel: 'ONLINE', customerUid: 'cust1', holdId: 'h1' });
    expect(
      env.store.has(Collections.UNIQUE_KEYS, `bookingRef__global__${out.bookingReference}`),
    ).toBe(true);
    expect(env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, 'h1')?.status).toBe('CONVERTED');
  });

  it('issues a distinct reference per booking (uniqueness)', async () => {
    seedHold();
    const a = await bookings.createBooking(env.deps, customer(), bookingInput());
    seedHold({ id: 'h2', seatLabels: ['1C'], expiresAt: later(10) });
    const b = await bookings.createBooking(
      env.deps,
      customer(),
      bookingInput({
        holdId: 'h2',
        passengers: [{ seatLabel: '1C', fullName: 'Chipo', phoneE164: null, isChild: false }],
      }),
    );
    expect(a.bookingReference).not.toBe(b.bookingReference);
    expect(
      env.store.all(Collections.UNIQUE_KEYS).filter((k) => k.kind === 'bookingRef'),
    ).toHaveLength(2);
  });

  it('rejects an expired hold', async () => {
    seedHold({ expiresAt: new Instant(Date.parse(T0) - 60_000) });
    expect(await codeOf(bookings.createBooking(env.deps, customer(), bookingInput()))).toBe(
      AppErrorCode.HOLD_EXPIRED,
    );
  });

  it('rejects a contact phone that is not the verified phone', async () => {
    seedHold();
    const ctx = customer();
    const unverified = { ...ctx, actor: { ...ctx.actor, verifiedPhone: null } };
    expect(await codeOf(bookings.createBooking(env.deps, unverified, bookingInput()))).toBe(
      AppErrorCode.PHONE_NOT_VERIFIED,
    );
  });

  it('rejects passengers that do not match the held seats', async () => {
    seedHold();
    expect(
      await codeOf(
        bookings.createBooking(
          env.deps,
          customer(),
          bookingInput({
            passengers: [{ seatLabel: '1A', fullName: 'Ada', phoneE164: null, isChild: false }],
          }),
        ),
      ),
    ).toBe(AppErrorCode.VALIDATION_FAILED);
  });

  it("hides another user's hold behind NOT_FOUND", async () => {
    seedHold();
    expect(await codeOf(bookings.createBooking(env.deps, customer('cust9'), bookingInput()))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });
});

describe('bookings-createCounterBooking', () => {
  it('fails with SHIFT_NOT_OPEN when the agent has no open shift', async () => {
    const code = await codeOf(bookings.createCounterBooking(env.deps, agent(), counterInput()));
    expect(code).toBe(AppErrorCode.SHIFT_NOT_OPEN);
    expect(env.store.all(Collections.BOOKINGS)).toHaveLength(0);
    expect(env.store.peek(tripSeatsPath('t1'), '1A')).toMatchObject({ status: 'AVAILABLE' });
  });

  it('takes cash: seats BOOKED, tickets issued, shift counters and ledger updated', async () => {
    seedShift();
    const out = await bookings.createCounterBooking(
      env.deps,
      agent(),
      counterInput({ cashTenderedMinor: 60_000 }),
    );
    expect(out).toMatchObject({ status: 'CONFIRMED', totalMinor: 50_000, changeDueMinor: 10_000 });
    expect(out.ticketIds).toHaveLength(2);
    expect(env.store.peek(tripSeatsPath('t1'), '1A')).toMatchObject({
      status: SeatStatus.BOOKED,
      bookingId: out.bookingId,
    });
    expect(env.store.all(Collections.TICKETS)).toHaveLength(2);
    expect(env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, 'sh1')).toMatchObject({
      cashSalesMinor: 50_000,
      ticketsSold: 2,
    });
    expect(env.store.all(Collections.LEDGER_ENTRIES).map((e) => e.entryType)).toContain(
      'GROSS_RECEIPT',
    );
    expect(env.store.audits().map((a) => a.action)).toContain('bookings.createCounterBooking');
  });

  it('rejects cash tendered below the total', async () => {
    seedShift();
    expect(
      await codeOf(
        bookings.createCounterBooking(env.deps, agent(), counterInput({ cashTenderedMinor: 100 })),
      ),
    ).toBe(AppErrorCode.PAYMENT_AMOUNT_MISMATCH);
  });

  it('is all-or-nothing when a seat is taken', async () => {
    seedShift();
    env.store.seed(tripSeatsPath('t1'), '1B', {
      ...(env.store.peek(tripSeatsPath('t1'), '1B') as Record<string, unknown>),
      status: SeatStatus.BOOKED,
    });
    expect(await codeOf(bookings.createCounterBooking(env.deps, agent(), counterInput()))).toBe(
      AppErrorCode.SEAT_UNAVAILABLE,
    );
    expect(env.store.all(Collections.BOOKINGS)).toHaveLength(0);
    expect(env.store.peek(tripSeatsPath('t1'), '1A')).toMatchObject({ status: 'AVAILABLE' });
  });

  it('holds seats for a mobile money sale and requires a provider', async () => {
    seedShift();
    expect(
      await codeOf(
        bookings.createCounterBooking(
          env.deps,
          agent(),
          counterInput({ paymentMethod: 'MOBILE_MONEY' }),
        ),
      ),
    ).toBe(AppErrorCode.VALIDATION_FAILED);

    const out = await bookings.createCounterBooking(
      env.deps,
      agent(),
      counterInput({ paymentMethod: 'MOBILE_MONEY', provider: 'MTN_MOMO' }),
    );
    expect(out.status).toBe('PENDING_PAYMENT');
    expect(env.store.peek(tripSeatsPath('t1'), '1A')).toMatchObject({ status: SeatStatus.HELD });
  });
});

describe('bookings reads', () => {
  it('getBooking is owner-scoped and tenant isolated', async () => {
    seedHold();
    const { bookingId } = await bookings.createBooking(env.deps, customer(), bookingInput());
    await expect(bookings.getBooking(env.deps, customer(), { bookingId })).resolves.toMatchObject({
      bookingId,
    });
    expect(await codeOf(bookings.getBooking(env.deps, customer('cust9'), { bookingId }))).toBe(
      AppErrorCode.NOT_FOUND,
    );
    expect(await codeOf(bookings.getBooking(env.deps, admin2(), { bookingId }))).toBe(
      AppErrorCode.NOT_FOUND,
    );
    await expect(bookings.getBooking(env.deps, admin1(), { bookingId })).resolves.toMatchObject({
      bookingId,
    });
  });

  it('lookupBooking requires the verified contact phone', async () => {
    seedHold();
    const { bookingReference } = await bookings.createBooking(env.deps, customer(), bookingInput());
    await expect(
      bookings.lookupBooking(env.deps, customer(), { bookingReference }),
    ).resolves.toMatchObject({ bookingReference });
    const ctx = customer();
    const other = { ...ctx, actor: { ...ctx.actor, verifiedPhone: '+260970000000' } };
    expect(await codeOf(bookings.lookupBooking(env.deps, other, { bookingReference }))).toBe(
      AppErrorCode.PHONE_NOT_VERIFIED,
    );
  });

  it('listBookings pages by cursor and is tenant scoped', async () => {
    for (let i = 0; i < 3; i += 1) {
      env.store.seed(Collections.BOOKINGS, `b${i}`, {
        id: `b${i}`,
        operatorId: 'op1',
        bookingReference: `BK${i}`,
        tripId: 't1',
        status: 'CONFIRMED',
        totalMinor: 1000,
        bookingFeeMinor: 0,
        currency: 'ZMW',
        expiresAt: later(10),
        ticketIds: [],
        createdAt: later(i),
      });
    }
    const page1 = await bookings.listBookings(env.deps, admin1(), { pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.page.nextCursor).toBe('b1');
    const page2 = await bookings.listBookings(env.deps, admin1(), {
      pageSize: 2,
      cursor: page1.page.nextCursor,
    });
    expect(page2.items.map((i) => i.bookingId)).toEqual(['b0']);
    expect(page2.page.nextCursor).toBeNull();
    expect(await codeOf(bookings.listBookings(env.deps, admin2(), { pageSize: 2 }))).toBe(
      'NO_ERROR',
    );
    const other = await bookings.listBookings(env.deps, admin2(), { pageSize: 2 });
    expect(other.items).toHaveLength(0);
  });
});

describe('bookings-cancelBooking', () => {
  function seedConfirmedBooking(): string {
    env.store.seed(Collections.BOOKINGS, 'bk1', {
      id: 'bk1',
      operatorId: 'op1',
      bookingReference: 'BKABC123',
      tripId: 't1',
      holdId: 'h1',
      channel: 'COUNTER',
      customerUid: null,
      agentUid: 'agent1',
      cashierShiftId: 'sh1',
      contact: { name: 'Ada', phoneE164: PHONE, email: null },
      passengers: [{ seatLabel: '1A', fullName: 'Ada', phoneE164: null, isChild: false }],
      boardingStopId: 's1',
      alightingStopId: 's3',
      fromCityId: 'lusaka',
      toCityId: 'ndola',
      departureAt: later(600),
      fareMinorPerSeat: 25_000,
      subtotalMinor: 25_000,
      bookingFeeMinor: 0,
      totalMinor: 25_000,
      currency: 'ZMW',
      status: 'CONFIRMED',
      paymentId: 'p1',
      ticketIds: ['tk1'],
      commissionRuleId: null,
      expiresAt: later(10),
      confirmedAt: now(),
      cancelledAt: null,
      cancelReason: null,
      schemaVersion: 1,
      createdAt: now(),
      createdBy: 'agent1',
      updatedAt: now(),
      updatedBy: 'agent1',
    });
    env.store.seed(Collections.PAYMENTS, 'p1', {
      id: 'p1',
      operatorId: 'op1',
      amountMinor: 25_000,
      refundedMinor: 0,
      status: 'SUCCESSFUL',
    });
    env.store.seed(Collections.TICKETS, 'tk1', {
      id: 'tk1',
      operatorId: 'op1',
      bookingId: 'bk1',
      status: 'ISSUED',
      seatLabel: '1A',
    });
    env.store.seed(tripSeatsPath('t1'), '1A', {
      ...(env.store.peek(tripSeatsPath('t1'), '1A') as Record<string, unknown>),
      status: SeatStatus.BOOKED,
      bookingId: 'bk1',
      ticketId: 'tk1',
    });
    return 'bk1';
  }

  it('frees seats, cancels tickets, requests a refund and audits', async () => {
    const bookingId = seedConfirmedBooking();
    const out = await bookings.cancelBooking(env.deps, admin1(), {
      bookingId,
      reason: 'passenger changed plans',
      requestRefund: true,
    });
    expect(out.status).toBe('CANCELLED');
    expect(env.store.peek(tripSeatsPath('t1'), '1A')).toMatchObject({
      status: SeatStatus.AVAILABLE,
      bookingId: null,
    });
    expect(env.store.peek<TicketDoc>(Collections.TICKETS, 'tk1')?.status).toBe('CANCELLED');
    expect(env.store.all(Collections.REFUNDS)).toHaveLength(1);
    expect(env.store.all(Collections.OUTBOX_EVENTS).map((e) => e.type)).toContain(
      'BOOKING_CANCELLED',
    );
    expect(env.store.audits().map((a) => a.action)).toContain('bookings.cancelBooking');
  });

  it('rejects an invalid state transition', async () => {
    env.store.seed(Collections.BOOKINGS, 'bk2', {
      id: 'bk2',
      operatorId: 'op1',
      status: 'REFUNDED',
      createdAt: now(),
    });
    expect(
      await codeOf(
        bookings.cancelBooking(env.deps, admin1(), {
          bookingId: 'bk2',
          reason: 'nope',
          requestRefund: false,
        }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
  });

  it('is tenant isolated', async () => {
    const bookingId = seedConfirmedBooking();
    expect(
      await codeOf(
        bookings.cancelBooking(env.deps, admin2(), {
          bookingId,
          reason: 'nope',
          requestRefund: false,
        }),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
  });
});
