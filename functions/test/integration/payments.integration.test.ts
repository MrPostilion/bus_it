/**
 * EMULATOR INTEGRATION TEST for the payment review fixes (C1, C3, H4). Skipped unless
 * FIRESTORE_EMULATOR_HOST is set. Run inside an emulator, e.g. on a non-default port:
 *   firebase emulators:exec --project demo-busit --only firestore \
 *     "npm run test:integration -w @bus-it/functions"
 * The database is cleared before the suite (emulator REST endpoint), so run it only against an
 * emulator, never a real project.
 *
 * Fixtures are built in a MemoryStore with the shared helpers and copied into Firestore, then
 * the real Firestore adapter runs the services, so transaction contention is real.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.FUNCTIONS_EMULATOR = 'true';
import {
  BookingStatus,
  Collections,
  LedgerEntryType,
  PaymentProviderId,
  PaymentStatus,
  Role,
  type BookingDoc,
  type LedgerEntryDoc,
  type PaymentDoc,
  type RefundDoc,
} from '@bus-it/shared';
import { firestoreStore, Instant, type Store } from '../../src/lib/store.js';
import { newId } from '../../src/lib/ids.js';
import type { Deps } from '../../src/lib/service-kit.js';
import * as pay from '../../src/modules/payments/payment-service.js';
import { MockPaymentProvider } from '../../src/modules/payments/providers.js';
import { cancelBooking, createBooking } from '../../src/modules/bookings/service.js';
import { holdSeats } from '../../src/modules/inventory/service.js';
import { generateKeyPair, setQrKeyPairForTests } from '../../src/lib/qr.js';
import { actor, makeEnv, T0 } from '../helpers/memory.js';
import { seedOperator } from '../helpers/fixtures.js';
import { seedSeats, seedTrip } from '../helpers/week2.js';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const project = process.env.GCLOUD_PROJECT ?? 'demo-busit';

async function clearEmulator(): Promise<void> {
  await fetch(`http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`, {
    method: 'DELETE',
  });
}

/** Builds the fixture in memory and copies every document into Firestore. */
async function seed(store: Store, withRule: boolean): Promise<void> {
  const mem = makeEnv();
  seedOperator(mem.store, 'op1');
  seedTrip(mem.store, 't1', 'op1');
  seedSeats(mem.store, 't1', 'op1', ['1A', '1B']);
  if (withRule) {
    mem.store.seed(Collections.COMMISSION_RULES, 'cr1', {
      id: 'cr1',
      operatorId: 'op1',
      version: 1,
      ticketPercentBp: 300,
      bookingFeeMinor: 500,
      bookingFeeBorneBy: 'CUSTOMER',
      parcelPercentBp: 0,
      parcelFixedFeeMinor: 0,
      exempt: false,
      exemptRouteIds: [],
      effectiveFrom: new Instant(Date.parse('2026-01-01T00:00:00Z')),
      effectiveTo: null,
      supersededBy: null,
      createdBy: 'seed',
      reason: 'pilot',
    });
    mem.store.seed(Collections.OPERATORS, 'op1', {
      ...mem.store.peek(Collections.OPERATORS, 'op1'),
      activeCommissionRuleId: 'cr1',
    });
  }
  const docs = [...mem.store.cols.entries()].flatMap(([col, rows]) =>
    [...rows.entries()].map(([id, data]) => ({ col, id, data })),
  );
  for (let i = 0; i < docs.length; i += 400) {
    await store.runTransaction(async (tx) => {
      for (const d of docs.slice(i, i + 400)) tx.set(d.col, d.id, d.data);
    });
  }
}

const base = actor(Role.CUSTOMER, null, 'cust1');
const customer = { ...base, actor: { ...base.actor, verifiedPhone: '+260970000001' } };
const admin = actor(Role.OPERATOR_ADMIN, 'op1', 'adm1');

describe.skipIf(!host)('payments on the Firestore emulator', () => {
  let deps: Deps;
  beforeAll(() => setQrKeyPairForTests(generateKeyPair('it-1')));
  beforeEach(async () => {
    vi.restoreAllMocks();
    await clearEmulator();
    const store = firestoreStore();
    deps = { ...makeEnv().deps, store, newId, clock: { now: () => new Date(T0) } };
  });

  it('C1: a booking confirms with a commission rule on real Firestore', async () => {
    await seed(deps.store, true);
    const ctx = customer;
    const hold = await holdSeats(deps, ctx, {
      tripId: 't1',
      seatLabels: ['1A', '1B'],
      boardingStopId: 's1',
      alightingStopId: 's3',
      idempotencyKey: newId(),
    });
    const booking = await createBooking(deps, ctx, {
      holdId: hold.holdId,
      contact: { name: 'Chanda', phoneE164: '+260970000001', email: null },
      passengers: [
        { seatLabel: '1A', fullName: 'A', phoneE164: null, isChild: false },
        { seatLabel: '1B', fullName: 'B', phoneE164: null, isChild: false },
      ],
      idempotencyKey: newId(),
    });
    const { bookingId } = booking;
    const view = await pay.initiatePayment(deps, ctx, {
      bookingId,
      provider: PaymentProviderId.MOCK,
      payerMsisdn: '+260970000001',
      idempotencyKey: newId(),
    });
    await pay.mockCompletePayment(deps, ctx, {
      paymentId: view.paymentId,
      outcome: 'SUCCESS',
      delaySeconds: 0,
    });
    const b = await deps.store.get<BookingDoc>(Collections.BOOKINGS, bookingId);
    expect(b?.status).toBe(BookingStatus.CONFIRMED);
    const entries = await deps.store.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
      { field: 'paymentId', op: '==', value: view.paymentId },
    ]);
    expect(entries.map((e) => e.entryType).sort()).toEqual(
      [
        LedgerEntryType.BOOKING_FEE,
        LedgerEntryType.GROSS_RECEIPT,
        LedgerEntryType.OPERATOR_NET,
        LedgerEntryType.PLATFORM_COMMISSION,
      ].sort(),
    );

    // H4: parallel replays never charge twice and never regress SUCCESSFUL.
    const charge = vi.spyOn(MockPaymentProvider.prototype, 'charge');
    await Promise.all(
      [1, 2, 3].map(() =>
        pay
          .initiatePayment(deps, ctx, {
            bookingId,
            provider: PaymentProviderId.MOCK,
            payerMsisdn: '+260970000001',
            idempotencyKey: newId(),
          })
          .catch(() => null),
      ),
    );
    expect(charge).not.toHaveBeenCalled();
    const p = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, view.paymentId);
    expect(p?.status).toBe(PaymentStatus.SUCCESSFUL);

    // C3: parallel approvals of one refund pay out once.
    await cancelBooking(deps, admin, { bookingId, reason: 'c', requestRefund: true });
    const refunds = await deps.store.query<RefundDoc>(Collections.REFUNDS, [
      { field: 'paymentId', op: '==', value: view.paymentId },
    ]);
    const refundId = refunds[0]?.id as string;
    const refundSpy = vi.spyOn(MockPaymentProvider.prototype, 'refund');
    await Promise.all(
      [1, 2, 3].map(() =>
        pay.decideRefund(deps, admin, { refundId, approve: true, reason: 'ok' }).catch(() => null),
      ),
    );
    expect(refundSpy).toHaveBeenCalledTimes(1);
    const after = await deps.store.get<PaymentDoc>(Collections.PAYMENTS, view.paymentId);
    expect(after).toMatchObject({ status: PaymentStatus.REFUNDED, refundedMinor: 50_500 });
  });
});
