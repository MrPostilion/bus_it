/**
 * Week 6: reporting dashboards, sales report, CSV export, settlements, audit queries, support
 * cases, push tokens, notification retry and commission-rule versioning. Pure over the in-memory
 * store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  Collections,
  LedgerDirection,
  LedgerEntryType,
  NotificationChannel,
  NotificationStatus,
  ParcelStatus,
  PaymentMethod,
  PaymentProviderId,
  PaymentPurpose,
  PaymentStatus,
  Role,
  SalesChannel,
  SettlementStatus,
  TicketStatus,
  TripStatus,
  type CommissionRuleDoc,
  type LedgerEntryDoc,
  type NotificationDoc,
  type ParcelDoc,
  type PaymentDoc,
  type PushTokenDoc,
  type SettlementStatementDoc,
  type SupportCaseDoc,
  type TicketDoc,
} from '@bus-it/shared';
import {
  confirmSettlement,
  exportReport,
  generateSettlement,
  getOperatorDashboard,
  getPlatformDashboard,
  getSalesReport,
  listTransactions,
  settlementId,
  sumLedger,
  toCsv,
} from '../src/modules/reporting/service.js';
import { createSupportCase, queryAuditLogs } from '../src/modules/audit/service.js';
import {
  pushTokenId,
  registerPushToken,
  retryNotification,
} from '../src/modules/notifications/service.js';
import { setCommissionRule } from '../src/modules/payments/service.js';
import { instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedTrip } from './helpers/week2.js';

let env: TestEnv;
const DATE = '2026-03-02';
const NOW_MS = Date.parse('2026-03-02T08:00:00.000Z');

const admin = () => actor(Role.OPERATOR_ADMIN, 'op1', 'mgr1');
const platform = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'root1');
const customer = () => actor(Role.CUSTOMER, null, 'cust1');

const ledger = (over: Partial<LedgerEntryDoc> = {}): LedgerEntryDoc => ({
  id: over.id ?? 'le1',
  operatorId: 'op1',
  entryType: LedgerEntryType.GROSS_RECEIPT,
  direction: LedgerDirection.CREDIT,
  amountMinor: 12_000,
  currency: 'ZMW',
  sourceType: 'PAYMENT',
  sourceId: 't1',
  paymentId: 'pay1',
  bookingId: 'bk1',
  parcelId: null,
  commissionRuleId: null,
  channel: SalesChannel.ONLINE,
  paymentMethod: PaymentMethod.MOBILE_MONEY,
  businessDate: DATE,
  reversesEntryId: null,
  occurredAt: instant(new Date(NOW_MS)),
  createdAt: instant(new Date(NOW_MS)),
  createdBy: 'agent1',
  correlationId: 'corr-1',
  ...over,
});

const ticket = (over: Partial<TicketDoc> = {}): TicketDoc => ({
  id: over.id ?? 'tk1',
  operatorId: 'op1',
  ticketNumber: 'T-1',
  bookingId: 'bk1',
  bookingReference: 'BK1',
  operatorName: 'Operator op1',
  tripId: 't1',
  customerUid: 'cust1',
  contactPhoneE164: '+260970000001',
  passengerName: 'Chanda Mwale',
  seatLabel: '1A',
  fromCityName: 'Lusaka',
  toCityName: 'Ndola',
  boardingStopId: 's1',
  boardingStationName: 'Lusaka',
  alightingStopId: 's2',
  departureAt: instant(new Date('2026-03-02T04:00:00.000Z')),
  busRegistration: 'ABC 1',
  amountPaidMinor: 12_000,
  currency: 'ZMW',
  status: TicketStatus.ISSUED,
  qrToken: 'tok',
  qrKid: 'k1',
  boardedAt: null,
  boardingEventId: null,
  reprintCount: 0,
  lastPrintedAt: null,
  schemaVersion: 1,
  createdAt: instant(new Date(NOW_MS)),
  createdBy: 'agent1',
  updatedAt: instant(new Date(NOW_MS)),
  updatedBy: 'agent1',
  ...over,
});

beforeEach(() => {
  env = makeEnv('2026-03-02T08:00:00.000Z');
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
});

describe('sumLedger', () => {
  it('adds credits and subtracts debits per entry type', () => {
    const totals = sumLedger([
      ledger({ id: 'a', amountMinor: 10_000 }),
      ledger({
        id: 'b',
        entryType: LedgerEntryType.PLATFORM_COMMISSION,
        direction: LedgerDirection.DEBIT,
        amountMinor: 1_000,
      }),
      ledger({
        id: 'c',
        entryType: LedgerEntryType.OPERATOR_NET,
        amountMinor: 9_000,
      }),
    ]);
    expect(totals.grossMinor).toBe(10_000);
    expect(totals.commissionMinor).toBe(-1_000);
    expect(totals.netMinor).toBe(9_000);
    expect(totals.entryCount).toBe(3);
  });
});

describe('reporting-getOperatorDashboard', () => {
  it('aggregates trips, tickets, revenue and parcels for the date', async () => {
    seedTrip(env.store, 't1', 'op1', {
      serviceDate: DATE,
      status: TripStatus.SCHEDULED,
      seatCapacity: 16,
      seatsAvailable: 10,
    });
    env.store.seed(Collections.TICKETS, 'tk1', ticket());
    env.store.seed(Collections.LEDGER_ENTRIES, 'le1', ledger());
    env.store.seed(Collections.LEDGER_ENTRIES, 'le2', ledger({ id: 'le2', amountMinor: 5_000 }));
    env.store.seed(Collections.PARCELS, 'pc1', {
      id: 'pc1',
      operatorId: 'op1',
      status: ParcelStatus.IN_TRANSIT,
    } as ParcelDoc);

    const out = await getOperatorDashboard(env.deps, admin(), { date: DATE });
    expect(out.date).toBe(DATE);
    expect(out.departuresToday).toBe(1);
    expect(out.activeBuses).toBe(1);
    expect(out.ticketsSold).toBe(1);
    expect(out.seatsAvailable).toBe(10);
    expect(out.occupancyPct).toBe(37.5);
    expect(out.ticketRevenueMinor).toBe(17_000);
    expect(out.parcelRevenueMinor).toBe(0);
    expect(out.cashMinor).toBe(0);
    expect(out.digitalMinor).toBe(17_000);
    expect(out.parcelsInTransit).toBe(1);
    expect(out.boardingProgress).toEqual([{ tripId: 't1', boarded: 0, total: 1 }]);
  });

  it('defaults to today in Africa/Lusaka', async () => {
    const out = await getOperatorDashboard(env.deps, admin(), {});
    expect(out.date).toBe('2026-03-02');
  });

  it('requires targetOperatorId for a platform caller', async () => {
    const code = await codeOf(getOperatorDashboard(env.deps, platform(), {}));
    expect(code).toBe('VALIDATION_FAILED');
  });
});

describe('reporting-getSalesReport', () => {
  it('pages rows and totals gross', async () => {
    for (const id of ['le1', 'le2', 'le3']) {
      env.store.seed(Collections.LEDGER_ENTRIES, id, ledger({ id, amountMinor: 1_000 }));
    }
    const first = await getSalesReport(env.deps, admin(), {
      fromDate: DATE,
      toDate: DATE,
      page: { pageSize: 2 },
    });
    expect(first.rows).toHaveLength(2);
    expect(first.totals.grossMinor).toBe(3_000);
    expect(first.page.nextCursor).toBe('le2');

    const second = await getSalesReport(env.deps, admin(), {
      fromDate: DATE,
      toDate: DATE,
      page: { pageSize: 2, cursor: first.page.nextCursor },
    });
    expect(second.rows).toHaveLength(1);
    expect(second.page.nextCursor).toBeNull();
  });

  it('excludes other tenants', async () => {
    env.store.seed(Collections.LEDGER_ENTRIES, 'le9', ledger({ id: 'le9', operatorId: 'op2' }));
    const out = await getSalesReport(env.deps, admin(), { fromDate: DATE, toDate: DATE });
    expect(out.rows).toHaveLength(0);
  });
});

describe('toCsv', () => {
  it('quotes cells containing commas or quotes', () => {
    expect(toCsv(['a', 'b'], [['x,y', 'he said "hi"']])).toBe('a,b\n"x,y","he said ""hi"""');
  });
});

describe('reporting-exportReport', () => {
  it('writes a CSV and returns a signed URL', async () => {
    env.store.seed(Collections.LEDGER_ENTRIES, 'le1', ledger());
    const writes: { path: string; body: string }[] = [];
    const deps = {
      ...env.deps,
      storage: {
        async putObject(path: string, bytes: Uint8Array) {
          writes.push({ path, body: new TextDecoder().decode(bytes) });
        },
        async signedUrl(path: string) {
          return `https://storage.test/${path}`;
        },
      },
    };
    const out = await exportReport(deps, admin(), {
      fromDate: DATE,
      toDate: DATE,
      report: 'SALES',
    });
    expect(out.rowCount).toBe(1);
    expect(out.url).toContain('reports/op1/SALES_');
    expect(writes[0]?.body.split('\n')[0]).toBe(
      'businessDate,entryType,direction,amountMinor,sourceType,sourceId',
    );
    expect(env.store.audits()).toHaveLength(1);
  });

  it('fails closed without a storage port', async () => {
    const code = await codeOf(
      exportReport(env.deps, admin(), { fromDate: DATE, toDate: DATE, report: 'SALES' }),
    );
    expect(code).toBe('NOT_IMPLEMENTED');
  });
});

describe('reporting-getPlatformDashboard', () => {
  it('sums across tenants for a platform caller', async () => {
    seedTrip(env.store, 't1', 'op1', { serviceDate: DATE, status: TripStatus.IN_TRANSIT });
    env.store.seed(Collections.LEDGER_ENTRIES, 'le1', ledger());
    env.store.seed(Collections.PAYMENTS, 'pay1', {
      id: 'pay1',
      operatorId: 'op1',
      status: PaymentStatus.SUCCESSFUL,
      createdAt: instant(new Date(NOW_MS)),
    } as unknown as PaymentDoc);

    const out = await getPlatformDashboard(env.deps, platform(), {
      fromDate: DATE,
      toDate: DATE,
    });
    expect(out.operatorsActive).toBe(2);
    expect(out.activeTrips).toBe(1);
    expect(out.grossBookingValueMinor).toBe(12_000);
    expect(out.paymentSuccessRatePct).toBe(100);
  });

  it('refuses an operator caller', async () => {
    const code = await codeOf(
      getPlatformDashboard(env.deps, admin(), { fromDate: DATE, toDate: DATE }),
    );
    expect(code).toBe('PERMISSION_DENIED');
  });
});

describe('reporting-listTransactions', () => {
  it('lists tenant payments with filters', async () => {
    env.store.seed(Collections.PAYMENTS, 'pay1', {
      id: 'pay1',
      operatorId: 'op1',
      paymentReference: 'P1',
      purpose: PaymentPurpose.BOOKING,
      bookingId: 'bk1',
      parcelId: null,
      method: PaymentMethod.MOBILE_MONEY,
      provider: PaymentProviderId.MOCK,
      channel: SalesChannel.ONLINE,
      amountMinor: 12_000,
      currency: 'ZMW',
      status: PaymentStatus.SUCCESSFUL,
      payerMsisdn: null,
      initiatedByUid: 'cust1',
      cashierShiftId: null,
      providerTransactionId: 'prov1',
      failureReason: null,
      expiresAt: instant(new Date(NOW_MS)),
      confirmedAt: instant(new Date(NOW_MS)),
      confirmedVia: 'WEBHOOK',
      refundedMinor: 0,
      providerFeeMinor: 0,
      isMock: true,
      createdAt: instant(new Date(NOW_MS)),
      createdBy: 'cust1',
      updatedAt: instant(new Date(NOW_MS)),
      updatedBy: 'cust1',
      schemaVersion: 1,
    } as PaymentDoc);

    const out = await listTransactions(env.deps, admin(), {
      pageSize: 25,
      status: PaymentStatus.SUCCESSFUL,
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.isMock).toBe(true);
    expect(out.rows[0]?.providerTransactionId).toBe('prov1');
  });
});

describe('reporting settlements', () => {
  const period = { periodStart: '2026-03-01', periodEnd: '2026-03-31' };
  // Settlement periods must be closed (end before today, Lusaka): run these in April.
  beforeEach(() => {
    env = makeEnv('2026-04-02T08:00:00.000Z');
    seedOperator(env.store, 'op1');
    seedOperator(env.store, 'op2');
  });

  it('generates a statement from ledger entries and is idempotent', async () => {
    env.store.seed(Collections.LEDGER_ENTRIES, 'le1', ledger());
    env.store.seed(
      Collections.LEDGER_ENTRIES,
      'le2',
      ledger({
        id: 'le2',
        entryType: LedgerEntryType.OPERATOR_NET,
        amountMinor: 11_000,
      }),
    );
    env.store.seed(
      Collections.LEDGER_ENTRIES,
      'le3',
      ledger({
        id: 'le3',
        entryType: LedgerEntryType.PLATFORM_COMMISSION,
        direction: LedgerDirection.DEBIT,
        amountMinor: 1_000,
      }),
    );

    const first = await generateSettlement(env.deps, platform(), { operatorId: 'op1', ...period });
    expect(first.id).toBe(settlementId('op1', period.periodStart, period.periodEnd));
    expect(first.netPayableMinor).toBe(11_000);

    const again = await generateSettlement(env.deps, platform(), { operatorId: 'op1', ...period });
    expect(again).toEqual(first);
    expect(env.store.all(Collections.SETTLEMENT_STATEMENTS)).toHaveLength(1);
  });

  it('confirms a statement once and records the reference', async () => {
    env.store.seed(Collections.LEDGER_ENTRIES, 'le1', ledger());
    const { id } = await generateSettlement(env.deps, platform(), { operatorId: 'op1', ...period });

    const out = await confirmSettlement(env.deps, platform(), {
      statementId: id,
      externalPaymentReference: 'BANK-123',
    });
    expect(out.id).toBe(id);
    const doc = env.store.peek<SettlementStatementDoc>(Collections.SETTLEMENT_STATEMENTS, id);
    expect(doc?.status).toBe(SettlementStatus.CONFIRMED);
    expect(doc?.externalPaymentReference).toBe('BANK-123');

    const again = await confirmSettlement(env.deps, platform(), {
      statementId: id,
      externalPaymentReference: 'BANK-999',
    });
    expect(again.netPayableMinor).toBe(out.netPayableMinor);
    expect(
      env.store.peek<SettlementStatementDoc>(Collections.SETTLEMENT_STATEMENTS, id)
        ?.externalPaymentReference,
    ).toBe('BANK-123');
  });

  it("refuses another tenant's statement", async () => {
    env.store.seed(Collections.SETTLEMENT_STATEMENTS, 'stl_x', {
      id: 'stl_x',
      operatorId: 'op2',
      netPayableMinor: 1,
      status: SettlementStatus.ISSUED,
    } as SettlementStatementDoc);
    const code = await codeOf(
      confirmSettlement(env.deps, admin(), {
        statementId: 'stl_x',
        externalPaymentReference: 'BANK-1',
      }),
    );
    expect(code).toBe('NOT_FOUND');
  });
});

describe('audit-queryAuditLogs', () => {
  it('returns only the tenant rows for an operator caller', async () => {
    env.store.seed(Collections.AUDIT_LOGS, 'a1', {
      id: 'a1',
      at: instant(new Date(NOW_MS)),
      actorUid: 'mgr1',
      actorRole: Role.OPERATOR_ADMIN,
      actorOperatorId: 'op1',
      operatorId: 'op1',
      crossTenant: false,
      action: 'bookings-create',
      resourceType: 'booking',
      resourceId: 'bk1',
      before: null,
      after: null,
      reason: null,
      correlationId: 'c1',
      appCheckVerified: true,
    });
    env.store.seed(Collections.AUDIT_LOGS, 'a2', {
      id: 'a2',
      at: instant(new Date(NOW_MS)),
      actorUid: 'mgr2',
      actorRole: Role.OPERATOR_ADMIN,
      actorOperatorId: 'op2',
      operatorId: 'op2',
      crossTenant: false,
      action: 'bookings-create',
      resourceType: 'booking',
      resourceId: 'bk2',
      before: null,
      after: null,
      reason: null,
      correlationId: 'c2',
      appCheckVerified: true,
    });

    const out = await queryAuditLogs(env.deps, admin(), { pageSize: 25 });
    expect(out.rows.map((r) => r.id)).toEqual(['a1']);

    const all = await queryAuditLogs(env.deps, platform(), { pageSize: 25 });
    expect(all.rows).toHaveLength(2);
  });
});

describe('audit-createSupportCase', () => {
  it('creates an OPEN case with the first note and audits it', async () => {
    const out = await createSupportCase(env.deps, admin(), {
      subject: 'Refund not received',
      relatedType: 'PAYMENT',
      relatedId: 'pay1',
      note: 'Customer called on 2 March',
    });
    const doc = env.store.peek<SupportCaseDoc>(Collections.SUPPORT_CASES, out.id);
    expect(doc?.status).toBe('OPEN');
    expect(doc?.operatorId).toBe('op1');
    expect(doc?.notes).toHaveLength(1);
    expect(env.store.audits()).toHaveLength(1);
  });
});

describe('notifications-registerPushToken', () => {
  it('stores the token under its hash, never the raw value', async () => {
    const out = await registerPushToken(env.deps, customer(), {
      token: 'fcm-token-abcdefghij',
      platform: 'android',
    });
    expect(out).toEqual({ ok: true });
    const id = pushTokenId('fcm-token-abcdefghij');
    const doc = env.store.peek<PushTokenDoc>(Collections.PUSH_TOKENS, id);
    expect(doc?.uid).toBe('cust1');
    expect(doc?.platform).toBe('android');
  });
});

describe('notifications-retryNotification', () => {
  const notification = (over: Partial<NotificationDoc> = {}): NotificationDoc => ({
    id: 'n1',
    operatorId: 'op1',
    template: 'BOOKING_CONFIRMED',
    channel: NotificationChannel.SMS,
    recipientUid: 'cust1',
    recipientPhoneE164: '+260970000001',
    variables: {},
    status: NotificationStatus.FAILED,
    attempts: 5,
    nextAttemptAt: null,
    lastAttemptAt: instant(new Date(NOW_MS)),
    providerMessageId: null,
    error: 'provider down',
    sourceEventId: 'ev1',
    createdAt: instant(new Date(NOW_MS)),
    expiresAt: instant(new Date(NOW_MS + 86_400_000)),
    ...over,
  });

  it('resets a failed notification to PENDING', async () => {
    env.store.seed(Collections.NOTIFICATIONS, 'n1', notification());
    const out = await retryNotification(env.deps, admin(), {
      notificationId: 'n1',
      reason: 'provider recovered',
    });
    expect(out).toEqual({ ok: true });
    const doc = env.store.peek<NotificationDoc>(Collections.NOTIFICATIONS, 'n1');
    expect(doc?.status).toBe(NotificationStatus.PENDING);
    expect(doc?.attempts).toBe(0);
  });

  it('refuses to retry an already sent notification', async () => {
    env.store.seed(
      Collections.NOTIFICATIONS,
      'n1',
      notification({ status: NotificationStatus.SENT }),
    );
    const code = await codeOf(
      retryNotification(env.deps, admin(), { notificationId: 'n1', reason: 'again' }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });
});

describe('payments-setCommissionRule', () => {
  it('creates version 1 and supersedes it with version 2', async () => {
    const first = await setCommissionRule(env.deps, platform(), {
      operatorId: 'op1',
      ticketPercentBp: 500,
      bookingFeeMinor: 500,
      bookingFeeBorneBy: 'CUSTOMER',
      parcelPercentBp: 300,
      parcelFixedFeeMinor: 200,
      exempt: false,
      exemptRouteIds: [],
      effectiveFrom: '2026-03-01T00:00:00.000Z',
      reason: 'Pilot terms',
    });
    expect(first.version).toBe(1);

    const second = await setCommissionRule(env.deps, platform(), {
      operatorId: 'op1',
      ticketPercentBp: 450,
      bookingFeeMinor: 500,
      bookingFeeBorneBy: 'CUSTOMER',
      parcelPercentBp: 300,
      parcelFixedFeeMinor: 200,
      exempt: false,
      exemptRouteIds: [],
      effectiveFrom: '2026-04-01T00:00:00.000Z',
      reason: 'Renegotiated',
    });
    expect(second.version).toBe(2);

    const old = env.store.peek<CommissionRuleDoc>(Collections.COMMISSION_RULES, first.id);
    expect(old?.supersededBy).toBe(second.id);
    expect(old?.effectiveTo).not.toBeNull();
    expect(env.store.all(Collections.COMMISSION_RULES)).toHaveLength(2);
  });

  it("refuses another tenant's operator", async () => {
    const code = await codeOf(
      setCommissionRule(env.deps, admin(), {
        operatorId: 'op2',
        ticketPercentBp: 500,
        bookingFeeMinor: 0,
        bookingFeeBorneBy: 'CUSTOMER',
        parcelPercentBp: 0,
        parcelFixedFeeMinor: 0,
        exempt: false,
        exemptRouteIds: [],
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        reason: 'nope',
      }),
    );
    expect(code).toBe('TENANT_MISMATCH');
  });
});
