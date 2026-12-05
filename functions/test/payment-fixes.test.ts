/**
 * Regression tests for the payment review fixes (docs/reviews/PAYMENT_REVIEW.md, C1-C3, H1-H9).
 * Every `it` names its finding and targets the pre-fix behaviour the review describes (commit 0b3e255);
 * pure over the in-memory store, which enforces "reads before writes" and retries a
 * transaction whose reads changed (Firestore-like optimistic concurrency), so `Promise.all`
 * races here are meaningful.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.FUNCTIONS_EMULATOR = 'true';
import {
  BookingStatus,
  Collections,
  LedgerDirection,
  LedgerEntryType,
  OutboxEventType,
  ParcelPaymentStatus,
  ParcelStatus,
  PaymentExceptionReason,
  PaymentExceptionStatus,
  PaymentProviderId,
  PaymentStatus,
  RefundStatus,
  Role,
  SeatHoldStatus,
  SeatStatus,
  TicketStatus,
  type BookingDoc,
  type CashierShiftDoc,
  type CommissionRuleDoc,
  type LedgerEntryDoc,
  type OperatorDoc,
  type OutboxEventDoc,
  type ParcelDoc,
  type PaymentDoc,
  type RefundDoc,
  type SettlementStatementDoc,
  type TicketDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import * as pay from '../src/modules/payments/payment-service.js';
import { MockPaymentProvider, type PaymentProvider } from '../src/modules/payments/providers.js';
import { reconcilePendingPayments } from '../src/modules/payments/background.js';
import { closeShift, setCommissionRule } from '../src/modules/payments/service.js';
import { cancelBooking } from '../src/modules/bookings/service.js';
import { cancelParcel, registerParcel } from '../src/modules/parcels/service.js';
import {
  confirmSettlement,
  generateSettlement,
  netPayableOf,
  sumLedger,
} from '../src/modules/reporting/service.js';
import { generateKeyPair, setQrKeyPairForTests } from '../src/lib/qr.js';
import { tripSeatsPath } from '../src/lib/paths.js';
import { Instant, instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, T0, type TestEnv } from './helpers/memory.js';
import { seedOpenShift, seedOperator, seedStation } from './helpers/fixtures.js';
import { seedSeats, seedTrip } from './helpers/week2.js';

let env: TestEnv;
let nowMs: number;
const T0_MS = Date.parse(T0);
const MIN = 60_000;

const customer = (uid = 'cust1') => actor(Role.CUSTOMER, null, uid);
const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1', 'adm1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'adm2');
const agent1 = () => actor(Role.TICKET_AGENT, 'op1', 'agent1');
const platform = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'root');

const FARE = 25_000;
const FEE = 500;

function seedRule(over: Partial<CommissionRuleDoc> = {}): CommissionRuleDoc {
  const rule: CommissionRuleDoc = {
    id: 'cr1',
    operatorId: 'op1',
    version: 1,
    ticketPercentBp: 300,
    bookingFeeMinor: FEE,
    bookingFeeBorneBy: 'CUSTOMER',
    parcelPercentBp: 500,
    parcelFixedFeeMinor: 100,
    exempt: false,
    exemptRouteIds: [],
    effectiveFrom: new Instant(Date.parse('2026-01-01T00:00:00Z')),
    effectiveTo: null,
    supersededBy: null,
    createdAt: new Instant(Date.parse('2026-01-01T00:00:00Z')),
    createdBy: 'seed',
    reason: 'pilot',
    ...over,
  };
  env.store.seed(Collections.COMMISSION_RULES, rule.id, rule);
  const op = env.store.peek<OperatorDoc>(Collections.OPERATORS, rule.operatorId);
  env.store.seed(Collections.OPERATORS, rule.operatorId, {
    ...op,
    activeCommissionRuleId: rule.id,
  });
  return rule;
}

/** A PENDING_PAYMENT online booking whose seats are HELD by its hold (as createBooking leaves it). */
function seedPendingBooking(
  id = 'bk1',
  labels: string[] = ['1A', '1B'],
  over: Partial<BookingDoc> = {},
): BookingDoc {
  const holdId = `h-${id}`;
  const holdExpiresAt = new Instant(T0_MS + 10 * MIN);
  for (const label of labels) {
    const seat = env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label);
    env.store.seed(tripSeatsPath('t1'), label, {
      ...seat,
      status: SeatStatus.HELD,
      holdId,
      holdExpiresAt,
      bookingId: id,
    });
  }
  env.store.seed(Collections.SEAT_HOLDS, holdId, {
    id: holdId,
    operatorId: 'op1',
    tripId: 't1',
    holderUid: 'cust1',
    channel: 'ONLINE',
    seatLabels: labels,
    boardingStopId: 's1',
    alightingStopId: 's3',
    status: SeatHoldStatus.CONVERTED,
    createdAt: new Instant(T0_MS),
    expiresAt: holdExpiresAt,
    maxExpiresAt: new Instant(T0_MS + 15 * MIN),
    extended: false,
    bookingId: id,
    releasedAt: null,
    releaseReason: 'CONVERTED',
    ttlAt: new Instant(T0_MS + 30 * 24 * 60 * MIN),
  });
  const ruleId = env.store.peek<OperatorDoc>(Collections.OPERATORS, 'op1')?.activeCommissionRuleId;
  const fee = ruleId ? FEE : 0;
  const subtotal = FARE * labels.length;
  const booking: BookingDoc = {
    id,
    operatorId: 'op1',
    bookingReference: `BK${id.toUpperCase()}`,
    tripId: 't1',
    holdId,
    channel: 'ONLINE',
    customerUid: 'cust1',
    agentUid: null,
    cashierShiftId: null,
    contact: { name: 'Chanda', phoneE164: '+260970000001', email: null },
    passengers: labels.map((seatLabel, i) => ({
      seatLabel,
      fullName: `Passenger ${i + 1}`,
      phoneE164: null,
      isChild: false,
    })),
    boardingStopId: 's1',
    alightingStopId: 's3',
    fromCityId: 'lusaka',
    toCityId: 'ndola',
    departureAt: new Instant(Date.parse('2026-03-02T04:00:00.000Z')),
    fareMinorPerSeat: FARE,
    subtotalMinor: subtotal,
    bookingFeeMinor: fee,
    totalMinor: subtotal + fee,
    currency: 'ZMW',
    status: 'PENDING_PAYMENT',
    paymentId: null,
    ticketIds: [],
    commissionRuleId: ruleId ?? null,
    expiresAt: holdExpiresAt,
    confirmedAt: null,
    cancelledAt: null,
    cancelReason: null,
    schemaVersion: 1,
    createdAt: new Instant(T0_MS),
    createdBy: 'cust1',
    updatedAt: new Instant(T0_MS),
    updatedBy: 'cust1',
    ...over,
  };
  env.store.seed(Collections.BOOKINGS, id, booking);
  return booking;
}

let keySeq = 0;
const key = () => `idem-${++keySeq}`;

const initiate = (bookingId = 'bk1', ctx = customer(), idempotencyKey = key()) =>
  pay.initiatePayment(env.deps, ctx, {
    bookingId,
    provider: PaymentProviderId.MOCK,
    payerMsisdn: '+260970000001',
    idempotencyKey,
  });

const complete = (paymentId: string, amountMinorOverride?: number, ctx = customer()) =>
  pay.mockCompletePayment(env.deps, ctx, {
    paymentId,
    outcome: 'SUCCESS',
    delaySeconds: 0,
    ...(amountMinorOverride === undefined ? {} : { amountMinorOverride }),
  });

const payment = (id: string) => env.store.peek<PaymentDoc>(Collections.PAYMENTS, id) as PaymentDoc;
const booking = (id = 'bk1') => env.store.peek<BookingDoc>(Collections.BOOKINGS, id) as BookingDoc;
const refundDoc = (id: string) => env.store.peek<RefundDoc>(Collections.REFUNDS, id) as RefundDoc;
const ledgerOf = (paymentId: string) =>
  env.store
    .all<LedgerEntryDoc>(Collections.LEDGER_ENTRIES)
    .filter((e) => e.paymentId === paymentId);
const amountsOf = (entries: LedgerEntryDoc[]) =>
  entries.map((e) => `${e.entryType}:${e.direction}:${e.amountMinor}`).sort();
const outbox = () => env.store.all<OutboxEventDoc>(Collections.OUTBOX_EVENTS);

/** Pays bk1 in full through the mock driver and returns the payment id. */
async function payBooking(bookingId = 'bk1'): Promise<string> {
  const view = await initiate(bookingId);
  await complete(view.paymentId);
  return view.paymentId;
}

beforeEach(() => {
  env = makeEnv();
  nowMs = T0_MS;
  env.deps.clock = { now: () => new Date(nowMs) };
  setQrKeyPairForTests(generateKeyPair('test-1'));
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedTrip(env.store, 't1', 'op1');
  seedSeats(env.store, 't1', 'op1', ['1A', '1B', '1C', '1D']);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ======================================================================== C1

describe('C1 confirmation with a commission rule', () => {
  it('C1: confirms, issues tickets, books seats and writes exact GROSS/FEE/COMMISSION/NET', async () => {
    seedRule();
    seedPendingBooking();
    const paymentId = await payBooking();

    const b = booking();
    expect(b.status).toBe(BookingStatus.CONFIRMED);
    expect(b.ticketIds).toHaveLength(2);
    expect(payment(paymentId).status).toBe(PaymentStatus.SUCCESSFUL);
    for (const label of ['1A', '1B']) {
      expect(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label)).toMatchObject({
        status: SeatStatus.BOOKED,
        bookingId: 'bk1',
      });
    }
    // 2 x K250 = K500 fare, K5 fee, 3% commission on the fare = K15, net K485.
    expect(amountsOf(ledgerOf(paymentId))).toEqual(
      [
        'BOOKING_FEE:CREDIT:500',
        'GROSS_RECEIPT:CREDIT:50500',
        'OPERATOR_NET:CREDIT:48500',
        'PLATFORM_COMMISSION:DEBIT:1500',
      ].sort(),
    );
    expect(netPayableOf(sumLedger(ledgerOf(paymentId)))).toBe(48_500);
  });
});

// ======================================================================== C2

describe('C2 mock completion is gated', () => {
  it('C2: a different customer cannot complete someone else’s payment (NOT_FOUND)', async () => {
    seedPendingBooking();
    const view = await initiate();
    expect(await codeOf(complete(view.paymentId, undefined, customer('cust2')))).toBe('NOT_FOUND');
    expect(payment(view.paymentId).status).toBe(PaymentStatus.PENDING);
    expect(booking().status).toBe(BookingStatus.PENDING_PAYMENT);
  });

  it('C2: other-tenant staff cannot complete it; the owner and platform staff can', async () => {
    seedPendingBooking();
    const view = await initiate();
    expect(await codeOf(complete(view.paymentId, undefined, admin2()))).toBe('NOT_FOUND');
    const out = await complete(view.paymentId, undefined, platform());
    expect(out.status).toBe(PaymentStatus.SUCCESSFUL);
  });

  it('C2: refuses a payment whose provider is not MOCK', async () => {
    seedPendingBooking();
    const view = await initiate();
    env.store.seed(Collections.PAYMENTS, view.paymentId, {
      ...payment(view.paymentId),
      provider: PaymentProviderId.AIRTEL_MONEY,
    });
    expect(await codeOf(complete(view.paymentId))).toBe('MOCK_PROVIDER_FORBIDDEN');
  });

  it('C2: impossible in production', async () => {
    seedPendingBooking();
    const view = await initiate();
    const saved = process.env.FUNCTIONS_EMULATOR;
    delete process.env.FUNCTIONS_EMULATOR;
    process.env.GCLOUD_PROJECT = 'busit-zm-prod';
    try {
      expect(await codeOf(complete(view.paymentId))).toBe('MOCK_PROVIDER_FORBIDDEN');
    } finally {
      process.env.FUNCTIONS_EMULATOR = saved ?? 'true';
      delete process.env.GCLOUD_PROJECT;
    }
    expect(payment(view.paymentId).status).toBe(PaymentStatus.PENDING);
  });
});

// ======================================================================== C3

describe('C3 refunds never exceed the amount received', () => {
  async function cancelledPaid(): Promise<string> {
    seedPendingBooking();
    const paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), {
      bookingId: 'bk1',
      reason: 'Passenger cancelled',
      requestRefund: false,
    });
    return paymentId;
  }

  it('C3: a second full refund request is refused while the first is REQUESTED', async () => {
    const paymentId = await cancelledPaid();
    await pay.requestRefund(env.deps, admin1(), {
      paymentId,
      reason: 'Full refund',
      idempotencyKey: key(),
    });
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin1(), {
          paymentId,
          reason: 'Full refund again',
          idempotencyKey: key(),
        }),
      ),
    ).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(payment(paymentId).refundReservedMinor).toBe(50_000);
  });

  it('C3: cancel-with-refund plus a manual request cannot refund twice', async () => {
    seedPendingBooking();
    const paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), {
      bookingId: 'bk1',
      reason: 'Cancelled',
      requestRefund: true,
    });
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin1(), {
          paymentId,
          reason: 'Manual',
          idempotencyKey: key(),
        }),
      ),
    ).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(env.store.all<RefundDoc>(Collections.REFUNDS)).toHaveLength(1);
  });

  it('C3: two legacy REQUESTED refunds approved in turn cannot exceed the amount', async () => {
    const paymentId = await cancelledPaid();
    for (const id of ['rA', 'rB']) {
      env.store.seed(Collections.REFUNDS, id, {
        ...{
          id,
          paymentId,
          bookingId: 'bk1',
          parcelId: null,
          amountMinor: 50_000,
          currency: 'ZMW',
          reason: 'legacy',
          status: RefundStatus.REQUESTED,
          requestedBy: 'adm1',
          approvedBy: null,
          approvedAt: null,
          providerRefundId: null,
          completedAt: null,
          failureReason: null,
          schemaVersion: 1,
          operatorId: 'op1',
          createdAt: new Instant(T0_MS),
          createdBy: 'adm1',
          updatedAt: new Instant(T0_MS),
          updatedBy: 'adm1',
        },
      });
    }
    await pay.decideRefund(env.deps, admin1(), { refundId: 'rA', approve: true, reason: 'ok' });
    expect(
      await codeOf(
        pay.decideRefund(env.deps, admin1(), { refundId: 'rB', approve: true, reason: 'ok' }),
      ),
    ).toBe('INVALID_STATE_TRANSITION'); // payment is now REFUNDED
    expect(payment(paymentId)).toMatchObject({
      refundedMinor: 50_000,
      status: PaymentStatus.REFUNDED,
    });
  });

  it('C3: concurrent approvals of one refund pay out once', async () => {
    const paymentId = await cancelledPaid();
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId,
      reason: 'Full',
      idempotencyKey: key(),
    });
    const refundSpy = vi.spyOn(MockPaymentProvider.prototype, 'refund');
    await Promise.all([
      pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'a' }),
      pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'b' }),
    ]);
    expect(refundSpy).toHaveBeenCalledTimes(1);
    expect(refundSpy.mock.calls[0]?.[0].refundReference).toBe(id);
    expect(payment(paymentId)).toMatchObject({
      refundedMinor: 50_000,
      refundReservedMinor: 0,
      status: PaymentStatus.REFUNDED,
    });
    expect(ledgerOf(paymentId).filter((e) => e.entryType === LedgerEntryType.REFUND)).toHaveLength(
      1,
    );
  });

  it('C3: partial refunds sum exactly to the amount, then the payment is REFUNDED', async () => {
    seedRule();
    const paymentId = await cancelledPaid(); // 50_500 with fee and commission
    for (const amountMinor of [20_000, 30_500]) {
      const { id } = await pay.requestRefund(env.deps, admin1(), {
        paymentId,
        amountMinor,
        reason: 'partial',
        idempotencyKey: key(),
      });
      await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' });
    }
    expect(payment(paymentId)).toMatchObject({
      refundedMinor: 50_500,
      status: PaymentStatus.REFUNDED,
    });
    // H6: fee, commission and net are fully reversed; nothing is left payable or kept.
    const totals = sumLedger(ledgerOf(paymentId));
    expect(totals.commissionMinor).toBe(0);
    expect(totals.bookingFeesMinor).toBe(0);
    expect(totals.netMinor).toBe(0);
    expect(netPayableOf(totals)).toBe(0);
    expect(booking().status).toBe(BookingStatus.REFUNDED);
  });

  it('C3: a provider failure releases the reservation; a throw keeps it APPROVED', async () => {
    const paymentId = await cancelledPaid();
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId,
      reason: 'x',
      idempotencyKey: key(),
    });
    vi.spyOn(MockPaymentProvider.prototype, 'refund').mockRejectedValueOnce(new Error('timeout'));
    await expect(
      pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' }),
    ).rejects.toThrow('timeout');
    expect(refundDoc(id).status).toBe(RefundStatus.APPROVED);
    expect(payment(paymentId).refundReservedMinor).toBe(50_000);

    // A repeat approval inside the retry window does not call the provider again.
    const spy = vi.spyOn(MockPaymentProvider.prototype, 'refund');
    spy.mockClear();
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'again' });
    expect(spy).not.toHaveBeenCalled();

    // After the window it retries with the same refund reference and completes.
    nowMs += 3 * MIN;
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'retry' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(refundDoc(id).status).toBe(RefundStatus.COMPLETED);
  });
});

// ======================================================================== H1

describe('H1 tenant isolation on every payment callable', () => {
  let paymentId: string;
  beforeEach(async () => {
    seedPendingBooking();
    paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), {
      bookingId: 'bk1',
      reason: 'c',
      requestRefund: false,
    });
  });

  it('H1: requestRefund on another operator’s payment is NOT_FOUND', async () => {
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin2(), { paymentId, reason: 'x', idempotencyKey: key() }),
      ),
    ).toBe('NOT_FOUND');
    expect(env.store.all(Collections.REFUNDS)).toHaveLength(0);
  });

  it('H1: decideRefund on another operator’s refund is NOT_FOUND', async () => {
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId,
      reason: 'x',
      idempotencyKey: key(),
    });
    expect(
      await codeOf(
        pay.decideRefund(env.deps, admin2(), { refundId: id, approve: true, reason: 'x' }),
      ),
    ).toBe('NOT_FOUND');
    expect(refundDoc(id).status).toBe(RefundStatus.REQUESTED);
    expect(payment(paymentId).status).toBe(PaymentStatus.SUCCESSFUL);
  });

  it('H1: getPaymentStatus and initiatePayment refuse other tenants and non-owners', async () => {
    expect(await codeOf(pay.getPaymentStatus(env.deps, admin2(), { paymentId }))).toBe('NOT_FOUND');
    expect(await codeOf(pay.getPaymentStatus(env.deps, customer('cust2'), { paymentId }))).toBe(
      'NOT_FOUND',
    );
    seedPendingBooking('bk2', ['1C']);
    expect(await codeOf(initiate('bk2', admin2()))).toBe('NOT_FOUND');
    expect(await codeOf(initiate('bk2', customer('cust2')))).toBe('NOT_FOUND');
  });

  it('H1: an operator naming another tenant gets TENANT_MISMATCH', async () => {
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin1(), {
          targetOperatorId: 'op2',
          paymentId,
          reason: 'x',
          idempotencyKey: key(),
        }),
      ),
    ).toBe('TENANT_MISMATCH');
  });

  it('H1: platform actions are allowed and audited crossTenant', async () => {
    const { id } = await pay.requestRefund(env.deps, platform(), {
      paymentId,
      reason: 'support',
      idempotencyKey: key(),
    });
    const audit = env.store.audits().find((a) => a.resourceId === id);
    expect(audit).toMatchObject({ action: 'refund.requested', crossTenant: true });
    expect(
      await codeOf(
        pay.requestRefund(env.deps, platform(), {
          targetOperatorId: 'op2',
          paymentId,
          reason: 'wrong tenant named',
          idempotencyKey: key(),
        }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('H1: resolvePaymentException on another operator’s booking is NOT_FOUND', async () => {
    seedPendingBooking('bk3', ['1C'], { status: 'PAYMENT_EXCEPTION', paymentId });
    expect(
      await codeOf(
        pay.resolvePaymentException(env.deps, admin2(), {
          bookingId: 'bk3',
          resolution: 'REFUND',
          reason: 'x',
        }),
      ),
    ).toBe('NOT_FOUND');
  });
});

// ======================================================================== H2

describe('H2 verified late and duplicate successes are recorded, never dropped', () => {
  it('H2(E): success after the payment EXPIRED still confirms a still-held booking', async () => {
    seedPendingBooking();
    const view = await initiate();
    env.store.seed(Collections.PAYMENTS, view.paymentId, {
      ...payment(view.paymentId),
      status: PaymentStatus.EXPIRED,
    });
    await complete(view.paymentId);
    expect(payment(view.paymentId).status).toBe(PaymentStatus.SUCCESSFUL);
    expect(booking().status).toBe(BookingStatus.CONFIRMED);
  });

  it('H2(G): success after the booking was cancelled is SUCCESSFUL + GROSS + NOT_PAYABLE exception', async () => {
    seedPendingBooking();
    const view = await initiate();
    await cancelBooking(env.deps, admin1(), {
      bookingId: 'bk1',
      reason: 'cancelled before paying',
      requestRefund: true,
    });
    await complete(view.paymentId);
    const p = payment(view.paymentId);
    expect(p).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      exceptionReason: PaymentExceptionReason.NOT_PAYABLE,
      exceptionStatus: PaymentExceptionStatus.OPEN,
      receivedAmountMinor: 50_000,
    });
    expect(booking().status).toBe(BookingStatus.CANCELLED);
    expect(amountsOf(ledgerOf(view.paymentId))).toEqual(['GROSS_RECEIPT:CREDIT:50000']);
    expect(outbox().some((e) => e.type === OutboxEventType.PAYMENT_EXCEPTION)).toBe(true);
    // ...and it is refundable (the booking no longer backs tickets).
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId: view.paymentId,
      reason: 'late payment',
      idempotencyKey: key(),
    });
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' });
    expect(payment(view.paymentId)).toMatchObject({
      status: PaymentStatus.REFUNDED,
      exceptionStatus: PaymentExceptionStatus.RESOLVED,
    });
  });

  it('H2(H): a second Pay tap reuses the live payment (one payment per booking)', async () => {
    seedPendingBooking();
    const charge = vi.spyOn(MockPaymentProvider.prototype, 'charge');
    const a = await initiate('bk1', customer(), 'tap-1');
    const b = await initiate('bk1', customer(), 'tap-2');
    expect(b.paymentId).toBe(a.paymentId);
    expect(env.store.all(Collections.PAYMENTS)).toHaveLength(1);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('H2(H): a success on a superseded payment for a CONFIRMED booking is a DUPLICATE exception', async () => {
    seedPendingBooking();
    const first = await initiate();
    nowMs += 16 * MIN; // first payment past its own 15-minute window
    env.store.seed(Collections.BOOKINGS, 'bk1', {
      ...booking(),
      expiresAt: new Instant(nowMs + 5 * MIN),
    });
    for (const label of ['1A', '1B']) {
      const seat = env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label);
      env.store.seed(tripSeatsPath('t1'), label, {
        ...seat,
        holdExpiresAt: new Instant(nowMs + 5 * MIN),
      });
    }
    const second = await initiate();
    expect(second.paymentId).not.toBe(first.paymentId);
    await complete(second.paymentId);
    expect(booking().status).toBe(BookingStatus.CONFIRMED);
    await complete(first.paymentId);
    expect(payment(first.paymentId)).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      exceptionReason: PaymentExceptionReason.DUPLICATE_PAYMENT,
    });
    expect(booking().paymentId).toBe(second.paymentId);
    expect(ledgerOf(first.paymentId).map((e) => e.entryType)).toEqual([
      LedgerEntryType.GROSS_RECEIPT,
    ]);
  });

  it('H2(timeout): a charge that throws leaves the payment INITIATED, and a later success counts', async () => {
    seedPendingBooking();
    vi.spyOn(MockPaymentProvider.prototype, 'charge').mockRejectedValueOnce(
      new Error('provider timeout'),
    );
    await expect(initiate()).rejects.toThrow('provider timeout');
    const p = env.store.all<PaymentDoc>(Collections.PAYMENTS)[0] as PaymentDoc;
    expect(p.status).toBe(PaymentStatus.INITIATED);
    await complete(p.id);
    expect(booking().status).toBe(BookingStatus.CONFIRMED);
  });

  it('H2: FAILED -> SUCCESSFUL is accepted for a verified result', async () => {
    seedPendingBooking();
    const view = await initiate();
    await pay.mockCompletePayment(env.deps, customer(), {
      paymentId: view.paymentId,
      outcome: 'FAILED',
      delaySeconds: 0,
    });
    expect(payment(view.paymentId).status).toBe(PaymentStatus.FAILED);
    await complete(view.paymentId);
    expect(payment(view.paymentId).status).toBe(PaymentStatus.SUCCESSFUL);
    expect(booking().status).toBe(BookingStatus.CONFIRMED);
  });
});

// ======================================================================== H3

describe('H3 reconcilePending survives a poison payment and checks amounts', () => {
  const seedLive = (id: string, createdMs: number, provider: string) =>
    env.store.seed(Collections.PAYMENTS, id, {
      id,
      operatorId: 'op1',
      paymentReference: `REF-${id}`,
      provider,
      status: PaymentStatus.PENDING,
      isMock: false,
      amountMinor: 1_000,
      providerTransactionId: null,
      createdAt: new Instant(createdMs),
      expiresAt: new Instant(createdMs + 60 * MIN),
    });

  it('H3: a throwing payment is counted and the rest are still processed, oldest first', async () => {
    seedLive('p-new', T0_MS - 5 * MIN, 'MTN_MOMO');
    seedLive('p-old', T0_MS - 9 * MIN, 'AIRTEL_MONEY');
    const order: string[] = [];
    const provider = (id: string): PaymentProvider =>
      ({
        id,
        isMock: false,
        charge: vi.fn(),
        refund: vi.fn(),
        status: async (ref: string) => {
          order.push(ref);
          if (id === 'AIRTEL_MONEY') throw new Error('provider 500');
          return {
            status: 'SUCCESSFUL',
            providerTransactionId: 'x',
            amountMinor: 999,
            currency: 'ZMW',
            failureReason: null,
          };
        },
      }) as unknown as PaymentProvider;
    const applied: unknown[] = [];
    const out = await reconcilePendingPayments({
      store: env.store,
      now: instant(new Date(T0_MS)),
      apply: async (_id, outcome) => void applied.push(outcome),
      providerFor: (id) => provider(id),
    });
    expect(order).toEqual(['REF-p-old', 'REF-p-new']);
    expect(out.errors).toBe(1);
    expect(out.confirmed).toBe(1);
    // The provider's amount and currency reach the verified-result path (H5 checks them).
    expect(applied[0]).toMatchObject({ amountMinor: 999, currency: 'ZMW' });
  });

  it('H3: a past-expiry payment whose provider cannot be queried is expired, not stuck', async () => {
    seedLive('p1', T0_MS - 90 * MIN, 'AIRTEL_MONEY');
    const out = await reconcilePendingPayments({
      store: env.store,
      now: instant(new Date(T0_MS)),
      apply: async () => undefined,
    });
    expect(out.expired).toBe(1);
    expect(payment('p1').status).toBe(PaymentStatus.EXPIRED);
  });
});

// ======================================================================== H4

describe('H4 initiatePayment replays never re-charge or regress', () => {
  it('H4: a replay with the same key after success keeps SUCCESSFUL and does not charge again', async () => {
    seedPendingBooking();
    const charge = vi.spyOn(MockPaymentProvider.prototype, 'charge');
    const view = await initiate('bk1', customer(), 'same-key');
    await complete(view.paymentId);
    const replay = await initiate('bk1', customer(), 'same-key');
    expect(replay.paymentId).toBe(view.paymentId);
    expect(replay.status).toBe(PaymentStatus.SUCCESSFUL);
    expect(payment(view.paymentId).status).toBe(PaymentStatus.SUCCESSFUL);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(charge.mock.calls[0]?.[0].idempotencyKey).toBe(payment(view.paymentId).paymentReference);
  });

  it('H4: a webhook that lands before the post-charge update is not overwritten with PENDING', async () => {
    seedPendingBooking();
    vi.spyOn(MockPaymentProvider.prototype, 'charge').mockImplementationOnce(async function (
      this: MockPaymentProvider,
      req,
    ) {
      // The provider's webhook confirms the payment while charge() is still returning.
      const p = env.store.all<PaymentDoc>(Collections.PAYMENTS)[0] as PaymentDoc;
      await complete(p.id);
      return {
        providerTransactionId: `MOCK-${req.paymentReference}`,
        status: 'PENDING',
        instruction: null,
        failureReason: null,
      };
    });
    const view = await initiate();
    expect(view.status).toBe(PaymentStatus.SUCCESSFUL);
    expect(booking().status).toBe(BookingStatus.CONFIRMED);
  });
});

// ======================================================================== H5

describe('H5 amount, currency and provider are verified', () => {
  it('H5: a K1.00 success on a K500 booking issues no tickets and opens AMOUNT_MISMATCH', async () => {
    seedPendingBooking();
    const view = await initiate();
    await complete(view.paymentId, 100);
    expect(payment(view.paymentId)).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      receivedAmountMinor: 100,
      exceptionReason: PaymentExceptionReason.AMOUNT_MISMATCH,
    });
    expect(booking().status).toBe(BookingStatus.PAYMENT_EXCEPTION);
    expect(env.store.all<TicketDoc>(Collections.TICKETS)).toHaveLength(0);
    expect(amountsOf(ledgerOf(view.paymentId))).toEqual(['GROSS_RECEIPT:CREDIT:100']);
    // Refund cap is the amount received, not the amount expected.
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin1(), {
          paymentId: view.paymentId,
          amountMinor: 101,
          reason: 'x',
          idempotencyKey: key(),
        }),
      ),
    ).toBe('PAYMENT_AMOUNT_MISMATCH');
  });

  it('H5: a non-ZMW or amount-less success changes nothing but opens an exception', async () => {
    seedPendingBooking();
    const view = await initiate();
    const base = {
      status: 'SUCCESSFUL' as const,
      providerTransactionId: 'x',
      failureReason: null,
      via: 'WEBHOOK' as const,
    };
    await pay.applyVerifiedPaymentResult(env.deps, platform(), view.paymentId, {
      ...base,
      amountMinor: 50_000,
      currency: 'USD',
    });
    expect(payment(view.paymentId)).toMatchObject({
      status: PaymentStatus.PENDING,
      exceptionReason: PaymentExceptionReason.CURRENCY_MISMATCH,
    });
    await pay.applyVerifiedPaymentResult(env.deps, platform(), view.paymentId, {
      ...base,
      amountMinor: null,
      currency: 'ZMW',
    });
    expect(payment(view.paymentId)).toMatchObject({
      status: PaymentStatus.PENDING,
      exceptionReason: PaymentExceptionReason.AMOUNT_UNVERIFIED,
    });
    expect(ledgerOf(view.paymentId)).toHaveLength(0);
    expect(booking().status).toBe(BookingStatus.PENDING_PAYMENT);
  });
});

// ======================================================================== H6

describe('H6 refunds void tickets, reverse the split, and support cash', () => {
  it('H6: the payment behind live tickets cannot be refunded until the booking is cancelled', async () => {
    seedPendingBooking();
    const paymentId = await payBooking();
    expect(
      await codeOf(
        pay.requestRefund(env.deps, admin1(), { paymentId, reason: 'x', idempotencyKey: key() }),
      ),
    ).toBe('INVALID_STATE_TRANSITION');
    await cancelBooking(env.deps, admin1(), { bookingId: 'bk1', reason: 'c', requestRefund: true });
    const refund = env.store.all<RefundDoc>(Collections.REFUNDS)[0] as RefundDoc;
    await pay.decideRefund(env.deps, admin1(), {
      refundId: refund.id,
      approve: true,
      reason: 'ok',
    });
    expect(booking().status).toBe(BookingStatus.REFUNDED);
    for (const t of env.store.all<TicketDoc>(Collections.TICKETS)) {
      expect(t.status).toBe(TicketStatus.REFUNDED);
    }
  });

  it('H6: a provider PENDING refund is PROCESSING, not COMPLETED, and keeps its reservation', async () => {
    seedPendingBooking();
    const paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), { bookingId: 'bk1', reason: 'c', requestRefund: true });
    const refund = env.store.all<RefundDoc>(Collections.REFUNDS)[0] as RefundDoc;
    vi.spyOn(MockPaymentProvider.prototype, 'refund').mockResolvedValueOnce({
      providerRefundId: 'r-1',
      status: 'PENDING',
      failureReason: null,
    });
    await pay.decideRefund(env.deps, admin1(), {
      refundId: refund.id,
      approve: true,
      reason: 'ok',
    });
    expect(refundDoc(refund.id).status).toBe(RefundStatus.PROCESSING);
    expect(payment(paymentId)).toMatchObject({ refundedMinor: 0, refundReservedMinor: 50_000 });
    expect(ledgerOf(paymentId).some((e) => e.entryType === LedgerEntryType.REFUND)).toBe(false);
  });

  it('H6: a cash refund is approved, then paid out from the cashier shift drawer', async () => {
    seedOpenShift(env.store, 'sh1', 'agent1', 'op1', { openingFloatMinor: 10_000 });
    seedPendingBooking('bkc', ['1C'], { status: 'CANCELLED', paymentId: 'cash1' });
    env.store.seed(Collections.PAYMENTS, 'cash1', {
      ...{
        id: 'cash1',
        operatorId: 'op1',
        paymentReference: 'PAYCASH1',
        purpose: 'BOOKING',
        bookingId: 'bkc',
        parcelId: null,
        method: 'CASH',
        provider: PaymentProviderId.CASH_COUNTER,
        channel: 'COUNTER',
        amountMinor: 25_000,
        currency: 'ZMW',
        status: PaymentStatus.SUCCESSFUL,
        payerMsisdn: null,
        initiatedByUid: 'agent1',
        cashierShiftId: 'sh0',
        providerTransactionId: null,
        failureReason: null,
        expiresAt: new Instant(T0_MS),
        confirmedAt: new Instant(T0_MS),
        confirmedVia: 'COUNTER_CASH',
        refundedMinor: 0,
        providerFeeMinor: 0,
        isMock: false,
        schemaVersion: 1,
        createdAt: new Instant(T0_MS),
        createdBy: 'agent1',
        updatedAt: new Instant(T0_MS),
        updatedBy: 'agent1',
      },
    });
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId: 'cash1',
      reason: 'cash refund',
      idempotencyKey: key(),
    });
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' });
    expect(refundDoc(id).status).toBe(RefundStatus.APPROVED);
    // The drawer holds only the K100 float: the K250 payout is refused.
    expect(
      await codeOf(pay.payCashRefund(env.deps, agent1(), { refundId: id, idempotencyKey: key() })),
    ).toBe('VALIDATION_FAILED');
    env.store.seed(Collections.CASHIER_SHIFTS, 'sh1', {
      ...env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, 'sh1'),
      cashSalesMinor: 40_000,
    });
    await pay.payCashRefund(env.deps, agent1(), { refundId: id, idempotencyKey: key() });
    expect(refundDoc(id)).toMatchObject({ status: RefundStatus.COMPLETED, cashierShiftId: 'sh1' });
    expect(payment('cash1').status).toBe(PaymentStatus.REFUNDED);
    expect(
      env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, 'sh1')?.cashRefundsMinor,
    ).toBe(25_000);
    // Expected cash at close = float + sales - refunds = 10_000 + 40_000 - 25_000.
    const closed = await closeShift(env.deps, agent1(), {
      shiftId: 'sh1',
      declaredCashMinor: 25_000,
    });
    expect(closed.expectedCashMinor).toBe(25_000);
    expect(closed.varianceMinor).toBe(0);
  });
});

// ======================================================================== H7

describe('H7 settlements', () => {
  const period = { operatorId: 'op1', periodStart: '2026-03-01', periodEnd: '2026-03-01' };
  const nextDay = () => {
    nowMs = T0_MS + 24 * 60 * MIN;
  };

  it('H7: an operator without a commission rule is paid the gross, not 0', async () => {
    seedPendingBooking();
    await payBooking();
    nextDay();
    const out = await generateSettlement(env.deps, platform(), period);
    expect(out.netPayableMinor).toBe(50_000);
  });

  it('H7: refunds in the period reduce the payable', async () => {
    seedRule();
    seedPendingBooking();
    const paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), {
      bookingId: 'bk1',
      reason: 'c',
      requestRefund: false,
    });
    const { id } = await pay.requestRefund(env.deps, admin1(), {
      paymentId,
      amountMinor: 10_100,
      reason: 'partial',
      idempotencyKey: key(),
    });
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' });
    nextDay();
    const out = await generateSettlement(env.deps, platform(), period);
    // net 48_500 less the operator's pro-rata share of the K101 refund (9_700).
    expect(out.netPayableMinor).toBe(38_800);
  });

  it('H7: open and overlapping periods are rejected; a stale statement cannot be confirmed', async () => {
    seedPendingBooking();
    await payBooking();
    expect(await codeOf(generateSettlement(env.deps, platform(), period))).toBe(
      'VALIDATION_FAILED',
    ); // ends today
    nextDay();
    const { id } = await generateSettlement(env.deps, platform(), period);
    expect(
      await codeOf(
        generateSettlement(env.deps, platform(), {
          operatorId: 'op1',
          periodStart: '2026-02-20',
          periodEnd: '2026-03-01',
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    // A back-dated entry makes the issued statement stale.
    const entry = env.store.all<LedgerEntryDoc>(Collections.LEDGER_ENTRIES)[0] as LedgerEntryDoc;
    env.store.seed(Collections.LEDGER_ENTRIES, 'late', { ...entry, id: 'late' });
    expect(
      await codeOf(
        confirmSettlement(env.deps, platform(), {
          statementId: id,
          externalPaymentReference: 'B1',
        }),
      ),
    ).toBe('INVALID_STATE_TRANSITION');
    expect(
      env.store.peek<SettlementStatementDoc>(Collections.SETTLEMENT_STATEMENTS, id)?.status,
    ).toBe('ISSUED');
  });

  it('H7: setCommissionRule activates an effective rule; bookings then carry it', async () => {
    const out = await setCommissionRule(env.deps, platform(), {
      operatorId: 'op1',
      ticketPercentBp: 300,
      bookingFeeMinor: 0,
      bookingFeeBorneBy: 'CUSTOMER',
      parcelPercentBp: 0,
      parcelFixedFeeMinor: 0,
      exempt: false,
      exemptRouteIds: [],
      effectiveFrom: '2026-02-01T00:00:00.000Z',
      reason: 'pilot',
    });
    expect(env.store.peek<OperatorDoc>(Collections.OPERATORS, 'op1')?.activeCommissionRuleId).toBe(
      out.id,
    );
  });
});

// ======================================================================== H8

describe('H8 parcel revenue is in the ledger and the shift', () => {
  const parcelInput = (over: Record<string, unknown> = {}) => ({
    sender: { name: 'Mwila Banda', phoneE164: '+260971111111' },
    recipient: { name: 'Chanda Zulu', phoneE164: '+260972222222' },
    originStationId: 'st-lsk',
    destinationStationId: 'st-ndl',
    description: 'Spare part',
    weightGrams: 2500,
    dimensionsCm: null,
    declaredValueMinor: 50_000,
    chargeMinor: 8_000,
    tripId: null,
    handlingInstructions: null,
    photoPath: null,
    externalMerchantReference: null,
    paymentMethod: 'CASH' as const,
    idempotencyKey: key(),
    ...over,
  });
  const clerk = () => actor(Role.PARCEL_AGENT, 'op1', 'clerk1');
  beforeEach(() => {
    seedStation(env.store, 'st-lsk', 'lusaka', 'op1');
    seedStation(env.store, 'st-ndl', 'ndola', 'op1');
  });

  it('H8: a cash parcel needs an open shift', async () => {
    expect(await codeOf(registerParcel(env.deps, clerk(), parcelInput()))).toBe('SHIFT_NOT_OPEN');
  });

  it('H8: a cash parcel writes a payment, the ledger split and the shift counters', async () => {
    seedRule();
    seedOpenShift(env.store, 'shp', 'clerk1', 'op1');
    const out = await registerParcel(env.deps, clerk(), parcelInput());
    expect(out.paymentId).not.toBeNull();
    const paymentId = out.paymentId as string;
    expect(payment(paymentId)).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      provider: PaymentProviderId.CASH_COUNTER,
      amountMinor: 8_000,
      parcelId: out.parcelId,
    });
    // 5% of K80 = K4 + K1 fixed = K5 commission; net K75.
    expect(amountsOf(ledgerOf(paymentId))).toEqual(
      [
        'GROSS_RECEIPT:CREDIT:8000',
        'OPERATOR_NET:CREDIT:7500',
        'PLATFORM_COMMISSION:DEBIT:500',
      ].sort(),
    );
    expect(env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, 'shp')).toMatchObject({
      cashSalesMinor: 8_000,
      parcelsRegistered: 1,
    });
    expect(env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId)?.cashierShiftId).toBe(
      'shp',
    );
  });

  it('H8: a zero charge is refused', async () => {
    seedOpenShift(env.store, 'shp', 'clerk1', 'op1');
    expect(await codeOf(registerParcel(env.deps, clerk(), parcelInput({ chargeMinor: 0 })))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('H8: mobile-money parcel success writes ledger; success on a cancelled parcel is an exception', async () => {
    const out = await registerParcel(
      env.deps,
      clerk(),
      parcelInput({ paymentMethod: 'MOBILE_MONEY' }),
    );
    const view = await pay.initiatePayment(env.deps, clerk(), {
      parcelId: out.parcelId,
      provider: PaymentProviderId.MOCK,
      payerMsisdn: '+260971111111',
      idempotencyKey: key(),
    });
    await cancelParcel(env.deps, actor(Role.OPERATOR_ADMIN, 'op1', 'adm1'), {
      parcelId: out.parcelId,
      reason: 'sender changed mind',
      requestRefund: false,
    });
    await complete(view.paymentId, undefined, clerk());
    expect(payment(view.paymentId)).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      exceptionReason: PaymentExceptionReason.NOT_PAYABLE,
    });
    expect(env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId)).toMatchObject({
      status: ParcelStatus.CANCELLED,
      paymentStatus: ParcelPaymentStatus.UNPAID,
    });
    expect(amountsOf(ledgerOf(view.paymentId))).toEqual(['GROSS_RECEIPT:CREDIT:8000']);

    const out2 = await registerParcel(
      env.deps,
      clerk(),
      parcelInput({ paymentMethod: 'MOBILE_MONEY' }),
    );
    const view2 = await pay.initiatePayment(env.deps, clerk(), {
      parcelId: out2.parcelId,
      provider: PaymentProviderId.MOCK,
      payerMsisdn: '+260971111111',
      idempotencyKey: key(),
    });
    await complete(view2.paymentId, undefined, clerk());
    expect(amountsOf(ledgerOf(view2.paymentId))).toEqual(
      ['GROSS_RECEIPT:CREDIT:8000', 'OPERATOR_NET:CREDIT:8000'].sort(),
    );
  });
});

// ======================================================================== H9

describe('H9 exception resolution moves money, seats and tickets', () => {
  /** bk1 paid after its seats were resold to bk-other. */
  async function seatsLost(): Promise<string> {
    seedRule();
    seedPendingBooking();
    const view = await initiate();
    for (const label of ['1A', '1B']) {
      const seat = env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label);
      env.store.seed(tripSeatsPath('t1'), label, {
        ...seat,
        status: SeatStatus.BOOKED,
        holdId: null,
        bookingId: 'bk-other',
      });
    }
    await complete(view.paymentId);
    return view.paymentId;
  }

  it('H9: seats lost -> PAYMENT_EXCEPTION with the receipt in the ledger', async () => {
    const paymentId = await seatsLost();
    expect(booking().status).toBe(BookingStatus.PAYMENT_EXCEPTION);
    expect(payment(paymentId).exceptionReason).toBe(PaymentExceptionReason.SEATS_LOST);
    expect(amountsOf(ledgerOf(paymentId))).toEqual(['GROSS_RECEIPT:CREDIT:50500']);
  });

  it('H9: REFUND creates a reserved refund request; approval refunds and closes the booking', async () => {
    const paymentId = await seatsLost();
    const { id } = await pay.resolvePaymentException(env.deps, platform(), {
      bookingId: 'bk1',
      resolution: 'REFUND',
      reason: 'no seats left',
    });
    expect(refundDoc(id)).toMatchObject({ status: RefundStatus.REQUESTED, amountMinor: 50_500 });
    expect(booking().status).toBe(BookingStatus.PAYMENT_EXCEPTION);
    await pay.decideRefund(env.deps, admin1(), { refundId: id, approve: true, reason: 'ok' });
    expect(booking().status).toBe(BookingStatus.REFUNDED);
    expect(payment(paymentId)).toMatchObject({
      status: PaymentStatus.REFUNDED,
      exceptionStatus: PaymentExceptionStatus.RESOLVED,
    });
    expect(netPayableOf(sumLedger(ledgerOf(paymentId)))).toBe(0);
  });

  it('H9: REBOOK_OTHER_SEATS issues tickets, books seats and writes the split', async () => {
    const paymentId = await seatsLost();
    await pay.resolvePaymentException(env.deps, platform(), {
      bookingId: 'bk1',
      resolution: 'REBOOK_OTHER_SEATS',
      seatLabels: ['1C', '1D'],
      reason: 'moved',
    });
    const b = booking();
    expect(b.status).toBe(BookingStatus.CONFIRMED);
    expect(b.ticketIds).toHaveLength(2);
    expect(b.passengers.map((p) => p.seatLabel)).toEqual(['1C', '1D']);
    for (const label of ['1C', '1D']) {
      expect(env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label)).toMatchObject({
        status: SeatStatus.BOOKED,
        bookingId: 'bk1',
      });
    }
    expect(amountsOf(ledgerOf(paymentId))).toEqual(
      [
        'BOOKING_FEE:CREDIT:500',
        'GROSS_RECEIPT:CREDIT:50500',
        'OPERATOR_NET:CREDIT:48500',
        'PLATFORM_COMMISSION:DEBIT:1500',
      ].sort(),
    );
    expect(payment(paymentId).exceptionStatus).toBe(PaymentExceptionStatus.RESOLVED);
  });

  it('H9: REBOOK_SAME_SEATS onto seats someone else holds is SEAT_UNAVAILABLE', async () => {
    await seatsLost();
    expect(
      await codeOf(
        pay.resolvePaymentException(env.deps, platform(), {
          bookingId: 'bk1',
          resolution: 'REBOOK_SAME_SEATS',
          reason: 'x',
        }),
      ),
    ).toBe('SEAT_UNAVAILABLE');
    expect(booking().status).toBe(BookingStatus.PAYMENT_EXCEPTION);
    expect(env.store.all(Collections.TICKETS)).toHaveLength(0);
  });
});

// ======================================================================== ledger direction sanity

describe('ledger reversal directions', () => {
  it('reversals point at the entry they reverse', async () => {
    seedRule();
    seedPendingBooking();
    const paymentId = await payBooking();
    await cancelBooking(env.deps, admin1(), { bookingId: 'bk1', reason: 'c', requestRefund: true });
    const refund = env.store.all<RefundDoc>(Collections.REFUNDS)[0] as RefundDoc;
    await pay.decideRefund(env.deps, admin1(), {
      refundId: refund.id,
      approve: true,
      reason: 'ok',
    });
    const entries = ledgerOf(paymentId);
    const reversal = entries.find((e) => e.entryType === LedgerEntryType.COMMISSION_REVERSAL);
    const commission = entries.find((e) => e.entryType === LedgerEntryType.PLATFORM_COMMISSION);
    expect(reversal).toMatchObject({
      direction: LedgerDirection.CREDIT,
      amountMinor: 1_500,
      reversesEntryId: commission?.id,
      sourceType: 'REFUND',
      sourceId: refund.id,
    });
  });
});
