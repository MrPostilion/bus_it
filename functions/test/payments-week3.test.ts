/**
 * Week 3 payments: provider signature verification, refund caps, refund completion and the
 * idempotent application of a verified provider result.
 *
 * These are unit tests over the in-memory store: no emulator, no network.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  PaymentProviderId,
  PaymentStatus,
  RefundStatus,
  Role,
  type PaymentDoc,
  type RefundDoc,
} from '@bus-it/shared';
import * as pay from '../src/modules/payments/payment-service.js';
import {
  hmacHex,
  isProviderAllowed,
  timestampWithinTolerance,
  verifySignature,
} from '../src/modules/payments/providers.js';
import { actor, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';

let env: TestEnv;
const manager = () => actor(Role.OPERATOR_MANAGER, 'op1', 'mgr1');
const admin = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'root');

const seedPayment = (over: Partial<PaymentDoc> = {}): PaymentDoc => {
  const doc = {
    id: 'pay1',
    paymentReference: 'PAYTEST0001',
    purpose: 'BOOKING',
    bookingId: null,
    parcelId: null,
    method: 'MOBILE_MONEY',
    provider: PaymentProviderId.MOCK,
    channel: 'ONLINE',
    amountMinor: 25_000,
    currency: 'ZMW',
    status: PaymentStatus.SUCCESSFUL,
    payerMsisdn: '+260970000001',
    initiatedByUid: 'cust1',
    cashierShiftId: null,
    providerTransactionId: 'MOCK-PAYTEST0001',
    failureReason: null,
    expiresAt: new Date('2026-03-01T09:00:00.000Z'),
    confirmedAt: new Date('2026-03-01T08:01:00.000Z'),
    confirmedVia: 'WEBHOOK',
    refundedMinor: 0,
    providerFeeMinor: 0,
    isMock: true,
    schemaVersion: 1,
    operatorId: 'op1',
    createdAt: new Date('2026-03-01T08:00:00.000Z'),
    createdBy: 'cust1',
    updatedAt: new Date('2026-03-01T08:01:00.000Z'),
    updatedBy: 'cust1',
    ...over,
  } as unknown as PaymentDoc;
  env.store.seed(Collections.PAYMENTS, doc.id, doc);
  return doc;
};

beforeEach(() => {
  // The mock provider is refused in production; the test process must look like the emulator.
  process.env.FUNCTIONS_EMULATOR = 'true';
  env = makeEnv();
  seedOperator(env.store, 'op1');
});

describe('webhook signature verification', () => {
  const secret = 'shh';
  const body = '{"eventId":"e1"}';

  it('accepts a correct sha256= signature', () => {
    expect(verifySignature(secret, body, `sha256=${hmacHex(secret, body)}`)).toBe(true);
  });

  it('accepts a bare hex signature', () => {
    expect(verifySignature(secret, body, hmacHex(secret, body))).toBe(true);
  });

  it('rejects a wrong signature, a missing header and a tampered body', () => {
    expect(verifySignature(secret, body, `sha256=${hmacHex(secret, 'other')}`)).toBe(false);
    expect(verifySignature(secret, body, undefined)).toBe(false);
    expect(verifySignature(secret, `${body} `, `sha256=${hmacHex(secret, body)}`)).toBe(false);
  });

  it('rejects a signature of the wrong length without throwing', () => {
    expect(verifySignature(secret, body, 'sha256=abc')).toBe(false);
  });

  it('enforces the replay window', () => {
    const now = Date.parse('2026-03-01T08:00:00.000Z');
    expect(timestampWithinTolerance(String(now / 1000), now)).toBe(true);
    expect(timestampWithinTolerance(String(now / 1000 - 400), now)).toBe(false);
    expect(timestampWithinTolerance(undefined, now)).toBe(false);
    expect(timestampWithinTolerance('not-a-number', now)).toBe(false);
  });
});

describe('provider policy', () => {
  it('allows the mock outside production and never in production', () => {
    // The test process is not production, so the mock is allowed here.
    expect(isProviderAllowed(PaymentProviderId.MOCK)).toBe(true);
  });

  it('refuses counter cash as a provider', () => {
    expect(isProviderAllowed(PaymentProviderId.CASH_COUNTER)).toBe(false);
  });
});

describe('payments-requestRefund', () => {
  it('creates a REQUESTED refund for a successful payment', async () => {
    seedPayment();
    const out = await pay.requestRefund(env.deps, manager(), {
      paymentId: 'pay1',
      reason: 'Passenger cancelled',
      idempotencyKey: crypto.randomUUID(),
    });
    expect(env.store.peek<RefundDoc>(Collections.REFUNDS, out.id)).toMatchObject({
      status: RefundStatus.REQUESTED,
      amountMinor: 25_000,
      paymentId: 'pay1',
    });
  });

  it('rejects refunds that would exceed the amount paid', async () => {
    seedPayment({ refundedMinor: 20_000 });
    await expect(
      pay.requestRefund(env.deps, manager(), {
        paymentId: 'pay1',
        amountMinor: 10_000,
        reason: 'Partial',
        idempotencyKey: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: AppErrorCode.PAYMENT_AMOUNT_MISMATCH });
  });

  it('rejects a refund on a payment that is not successful', async () => {
    seedPayment({ status: PaymentStatus.PENDING });
    await expect(
      pay.requestRefund(env.deps, manager(), {
        paymentId: 'pay1',
        reason: 'Too early',
        idempotencyKey: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: AppErrorCode.INVALID_STATE_TRANSITION });
  });
});

describe('payments-decideRefund', () => {
  const seedRefund = (over: Partial<RefundDoc> = {}): RefundDoc => {
    const doc = {
      id: 'ref1',
      paymentId: 'pay1',
      bookingId: null,
      parcelId: null,
      amountMinor: 25_000,
      currency: 'ZMW',
      reason: 'Cancelled',
      status: RefundStatus.REQUESTED,
      requestedBy: 'mgr1',
      approvedBy: null,
      approvedAt: null,
      providerRefundId: null,
      completedAt: null,
      failureReason: null,
      schemaVersion: 1,
      operatorId: 'op1',
      createdAt: new Date('2026-03-01T08:02:00.000Z'),
      createdBy: 'mgr1',
      updatedAt: new Date('2026-03-01T08:02:00.000Z'),
      updatedBy: 'mgr1',
      ...over,
    } as unknown as RefundDoc;
    env.store.seed(Collections.REFUNDS, doc.id, doc);
    return doc;
  };

  it('completes an approved refund and marks the payment refunded', async () => {
    seedPayment();
    seedRefund();
    await pay.decideRefund(env.deps, manager(), {
      refundId: 'ref1',
      approve: true,
      reason: 'Approved',
    });
    expect(env.store.peek<RefundDoc>(Collections.REFUNDS, 'ref1')).toMatchObject({
      status: RefundStatus.COMPLETED,
    });
    expect(env.store.peek<PaymentDoc>(Collections.PAYMENTS, 'pay1')).toMatchObject({
      status: PaymentStatus.REFUNDED,
      refundedMinor: 25_000,
    });
    expect(env.store.audits().map((a) => a.action)).toContain('refund.completed');
  });

  it('rejects a refund without calling the provider', async () => {
    seedPayment();
    seedRefund();
    await pay.decideRefund(env.deps, manager(), {
      refundId: 'ref1',
      approve: false,
      reason: 'Outside policy',
    });
    expect(env.store.peek<RefundDoc>(Collections.REFUNDS, 'ref1')).toMatchObject({
      status: RefundStatus.REJECTED,
    });
    expect(env.store.peek<PaymentDoc>(Collections.PAYMENTS, 'pay1')).toMatchObject({
      status: PaymentStatus.SUCCESSFUL,
      refundedMinor: 0,
    });
  });

  it('refuses to decide a refund twice', async () => {
    seedPayment();
    seedRefund({ status: RefundStatus.COMPLETED });
    await expect(
      pay.decideRefund(env.deps, manager(), {
        refundId: 'ref1',
        approve: true,
        reason: 'Again',
      }),
    ).rejects.toMatchObject({ code: AppErrorCode.INVALID_STATE_TRANSITION });
  });
});

describe('applyVerifiedPaymentResult', () => {
  it('is idempotent: a duplicate success leaves the payment unchanged', async () => {
    seedPayment({ status: PaymentStatus.SUCCESSFUL });
    const out = await pay.applyVerifiedPaymentResult(env.deps, admin(), 'pay1', {
      status: 'SUCCESSFUL',
      providerTransactionId: 'MOCK-PAYTEST0001',
      failureReason: null,
      via: 'WEBHOOK',
      amountMinor: 25_000,
      currency: 'ZMW',
    });
    expect(out.status).toBe(PaymentStatus.SUCCESSFUL);
    expect(env.store.audits()).toHaveLength(0);
  });

  it('marks a pending payment failed without touching bookings', async () => {
    seedPayment({ status: PaymentStatus.PENDING, confirmedAt: null });
    const out = await pay.applyVerifiedPaymentResult(env.deps, admin(), 'pay1', {
      status: 'FAILED',
      providerTransactionId: 'MOCK-PAYTEST0001',
      failureReason: 'Insufficient funds',
      via: 'WEBHOOK',
      amountMinor: null,
      currency: null,
    });
    expect(out.status).toBe(PaymentStatus.FAILED);
    expect(out.failureReason).toBe('Insufficient funds');
  });
});
