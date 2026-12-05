/**
 * Week 6 reporting: operator and platform dashboards, sales report, CSV export, transaction list
 * and settlement statements.
 *
 * Rules enforced here: the tenant comes from the AuthContext (`requireTenant`), never the payload;
 * money is summed as integer ngwee; settlement statements are deterministic per operator+period so
 * a repeat call is a no-op (registry idempotency `NATURAL`); CSV export fails closed when no
 * storage port is configured.
 */
import type { z } from 'zod';
import {
  AppErrorCode,
  Collections,
  LedgerDirection,
  LedgerEntryType,
  OperatorStatus,
  ParcelStatus,
  PaymentMethod,
  PaymentStatus,
  SalesChannel,
  SettlementStatus,
  TicketStatus,
  TripStatus,
  lusakaDateKey,
  type LedgerEntryDoc,
  type OperatorDoc,
  type ParcelDoc,
  type PaymentDoc,
  type SettlementStatementDoc,
  type TicketDoc,
  type TripDoc,
} from '@bus-it/shared';
import type {
  confirmSettlementInput,
  exportReportInput,
  generateSettlementInput,
  listTransactionsInput,
  operatorDashboardInput,
  platformDashboardInput,
  salesReportInput,
} from '@bus-it/shared';
import { assertCanAccessTenant, requireTenant, resolveTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { audit, notFound, nowOf, type Deps, type ServiceCtx } from '../../lib/service-kit.js';
import type { Tx } from '../../lib/store.js';
import { SETTLEMENT_REJECT_OPEN_PERIODS, SETTLEMENT_REJECT_OVERLAPS } from '../payments/policy.js';

export type OperatorDashboardInput = z.infer<typeof operatorDashboardInput>;
export type SalesReportInput = z.infer<typeof salesReportInput>;
export type ExportReportInput = z.infer<typeof exportReportInput>;
export type PlatformDashboardInput = z.infer<typeof platformDashboardInput>;
export type ListTransactionsInput = z.infer<typeof listTransactionsInput>;
export type GenerateSettlementInput = z.infer<typeof generateSettlementInput>;
export type ConfirmSettlementInput = z.infer<typeof confirmSettlementInput>;

const ms = (t: { toMillis(): number }): number => t.toMillis();
const dayOf = (t: { toMillis(): number }): string => lusakaDateKey(new Date(ms(t)));
const inRange = (day: string, from: string, to: string): boolean => day >= from && day <= to;

/** Deterministic statement id: one statement per operator and period. */
export const settlementId = (operatorId: string, from: string, to: string): string =>
  `stl_${operatorId}_${from}_${to}`;

interface LedgerTotals {
  grossMinor: number;
  commissionMinor: number;
  bookingFeesMinor: number;
  providerFeesMinor: number;
  refundsMinor: number;
  netMinor: number;
  entryCount: number;
}

const emptyTotals = (): LedgerTotals => ({
  grossMinor: 0,
  commissionMinor: 0,
  bookingFeesMinor: 0,
  providerFeesMinor: 0,
  refundsMinor: 0,
  netMinor: 0,
  entryCount: 0,
});

/** Sums ledger entries by type. Credits add, debits subtract; every amount stays integer ngwee. */
export function sumLedger(entries: readonly LedgerEntryDoc[]): LedgerTotals {
  const t = emptyTotals();
  for (const e of entries) {
    const signed = e.direction === LedgerDirection.CREDIT ? e.amountMinor : -e.amountMinor;
    t.entryCount += 1;
    switch (e.entryType) {
      case LedgerEntryType.GROSS_RECEIPT:
        t.grossMinor += signed;
        break;
      case LedgerEntryType.PLATFORM_COMMISSION:
      case LedgerEntryType.COMMISSION_REVERSAL:
        // Commission is a debit; its reversal (on refunds) is a credit that reduces it.
        t.commissionMinor += signed;
        break;
      case LedgerEntryType.BOOKING_FEE:
        t.bookingFeesMinor += signed;
        break;
      case LedgerEntryType.PROVIDER_FEE:
        t.providerFeesMinor += signed;
        break;
      case LedgerEntryType.REFUND:
        t.refundsMinor += signed;
        break;
      case LedgerEntryType.OPERATOR_NET:
        t.netMinor += signed;
        break;
      default:
        break;
    }
  }
  return t;
}

/**
 * Operator payable for a set of ledger entries (H7, docs/adr/0020). Uses the signed totals of
 * `sumLedger` (credits +, debits -):
 *
 *   netPayable = gross - bookingFees + commission + refunds + providerFees
 *
 * i.e. money received, minus the platform's booking fees, minus platform commission, minus
 * refunds paid out, minus provider fees, with every reversal already netted into its type. It
 * does not depend on OPERATOR_NET rows, so an operator without a commission rule is still paid
 * and refunds always reduce the payable. The result can be negative (refunds in a period with
 * little revenue); it is then carried as a negative statement, never clamped.
 */
export function netPayableOf(t: LedgerTotals): number {
  return (
    t.grossMinor - t.bookingFeesMinor + t.commissionMinor + t.refundsMinor + t.providerFeesMinor
  );
}

const pct = (part: number, whole: number): number =>
  whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;

// ------------------------------------------------------------------ operator dashboard

export async function getOperatorDashboard(
  deps: Deps,
  ctx: ServiceCtx,
  input: OperatorDashboardInput,
) {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const date = input.date ?? lusakaDateKey(deps.clock.now());

  const ledger = await deps.store.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
    { field: 'operatorId', op: '==', value: scope.operatorId },
    { field: 'businessDate', op: '==', value: date },
  ]);

  const ticketRevenueMinor = ledger
    .filter((e) => e.entryType === LedgerEntryType.GROSS_RECEIPT && e.bookingId !== null)
    .reduce((n, e) => n + e.amountMinor, 0);
  const parcelRevenueMinor = ledger
    .filter((e) => e.entryType === LedgerEntryType.GROSS_RECEIPT && e.parcelId !== null)
    .reduce((n, e) => n + e.amountMinor, 0);
  const cashMinor = ledger
    .filter(
      (e) =>
        e.entryType === LedgerEntryType.GROSS_RECEIPT && e.paymentMethod === PaymentMethod.CASH,
    )
    .reduce((n, e) => n + e.amountMinor, 0);
  const digitalMinor = ticketRevenueMinor + parcelRevenueMinor - cashMinor;

  const trips = (
    await deps.store.query<TripDoc>(Collections.TRIPS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'serviceDate', op: '==', value: date },
    ])
  ).filter((t) => t.status !== TripStatus.CANCELLED);

  const tickets = (
    await deps.store.query<TicketDoc>(Collections.TICKETS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
    ])
  ).filter((t) => t.status !== TicketStatus.CANCELLED && dayOf(t.departureAt) === date);

  const capacity = trips.reduce((n, t) => n + t.seatCapacity, 0);
  const seatsAvailable = trips.reduce((n, t) => n + t.seatsAvailable, 0);

  const boardingProgress = trips.map((t) => {
    const forTrip = tickets.filter((k) => k.tripId === t.id);
    return {
      tripId: t.id,
      boarded: forTrip.filter((k) => k.boardedAt !== null).length,
      total: forTrip.length,
    };
  });

  const parcels = await deps.store.query<ParcelDoc>(Collections.PARCELS, [
    { field: 'operatorId', op: '==', value: scope.operatorId },
  ]);
  const parcelsInTransit = parcels.filter(
    (p) => p.status === ParcelStatus.IN_TRANSIT || p.status === ParcelStatus.LOADED,
  ).length;
  const parcelsAwaitingCollection = parcels.filter(
    (p) => p.status === ParcelStatus.ARRIVED || p.status === ParcelStatus.READY_FOR_COLLECTION,
  ).length;

  const pendingPayments = (
    await deps.store.query<PaymentDoc>(Collections.PAYMENTS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'status', op: '==', value: PaymentStatus.PENDING },
    ])
  ).length;

  return {
    date,
    departuresToday: trips.length,
    activeBuses: new Set(trips.map((t) => t.busId)).size,
    ticketsSold: tickets.length,
    seatsAvailable,
    occupancyPct: pct(capacity - seatsAvailable, capacity),
    ticketRevenueMinor,
    parcelRevenueMinor,
    cashMinor,
    digitalMinor,
    pendingPayments,
    boardingProgress,
    parcelsInTransit,
    parcelsAwaitingCollection,
  };
}

// ------------------------------------------------------------------ sales report

export async function getSalesReport(deps: Deps, ctx: ServiceCtx, input: SalesReportInput) {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const pageSize = input.page?.pageSize ?? 25;
  const cursor = input.page?.cursor ?? null;

  const entries = (
    await deps.store.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'entryType', op: '==', value: LedgerEntryType.GROSS_RECEIPT },
    ])
  )
    .filter((e) => inRange(e.businessDate, input.fromDate, input.toDate))
    .filter((e) => (input.tripId ? e.sourceId === input.tripId : true))
    .filter((e) => (input.paymentMethod ? e.paymentMethod === input.paymentMethod : true))
    .filter((e) => (input.channel ? e.channel === input.channel : true))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const start = cursor ? entries.findIndex((e) => e.id === cursor) + 1 : 0;
  const slice = entries.slice(start, start + pageSize);
  const nextCursor = start + pageSize < entries.length ? (slice.at(-1)?.id ?? null) : null;

  const rows = slice.map((e) => ({
    businessDate: e.businessDate,
    bookingReference: e.bookingId ?? e.parcelId ?? e.sourceId,
    tripId: e.sourceId,
    routeCode: e.channel ?? SalesChannel.ONLINE,
    channel: e.channel ?? SalesChannel.ONLINE,
    paymentMethod: e.paymentMethod ?? PaymentMethod.CASH,
    agentUid: e.createdBy,
    grossMinor: e.amountMinor,
    commissionMinor: 0,
    netMinor: e.amountMinor,
  }));

  const grossMinor = entries.reduce((n, e) => n + e.amountMinor, 0);

  return {
    rows,
    totals: { grossMinor, commissionMinor: 0, netMinor: grossMinor },
    page: { nextCursor },
  };
}

// ------------------------------------------------------------------ CSV export

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (header: readonly string[], rows: readonly (readonly unknown[])[]): string =>
  [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');

export async function exportReport(deps: Deps, ctx: ServiceCtx, input: ExportReportInput) {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  if (!deps.storage) {
    throw new AppError(
      AppErrorCode.NOT_IMPLEMENTED,
      'Report export needs object storage; configure the storage port',
    );
  }

  const ledger = (
    await deps.store.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
    ])
  ).filter((e) => inRange(e.businessDate, input.fromDate, input.toDate));

  const header = [
    'businessDate',
    'entryType',
    'direction',
    'amountMinor',
    'sourceType',
    'sourceId',
  ];
  const rows = ledger.map((e) => [
    e.businessDate,
    e.entryType,
    e.direction,
    e.amountMinor,
    e.sourceType,
    e.sourceId,
  ]);
  const csv = toCsv(header, rows);

  const now = nowOf(deps);
  const path = `reports/${scope.operatorId}/${input.report}_${input.fromDate}_${input.toDate}.csv`;
  const expiresAtMs = now.toMillis() + 15 * 60_000;
  await deps.storage.putObject(path, new TextEncoder().encode(csv), 'text/csv');
  const url = await deps.storage.signedUrl(path, expiresAtMs);

  await deps.store.runTransaction(async (tx) => {
    audit(tx, ctx, {
      action: 'reporting.exportReport',
      resourceType: 'report',
      resourceId: path,
      operatorId: scope.operatorId,
      reason: `${input.report} ${input.fromDate}..${input.toDate}`,
      after: { rowCount: rows.length, report: input.report },
    });
  });

  return { url, expiresAt: new Date(expiresAtMs).toISOString(), rowCount: rows.length };
}

// ------------------------------------------------------------------ platform dashboard

export async function getPlatformDashboard(
  deps: Deps,
  ctx: ServiceCtx,
  input: PlatformDashboardInput,
) {
  if (!ctx.actor.isPlatform) {
    throw new AppError(
      AppErrorCode.PERMISSION_DENIED,
      'Platform dashboard requires a platform role',
    );
  }

  const operators = await deps.store.query<OperatorDoc>(Collections.OPERATORS, [
    { field: 'status', op: '==', value: OperatorStatus.ACTIVE },
  ]);
  const buses = await deps.store.query<{ id: string }>(Collections.BUSES, []);
  const trips = (await deps.store.query<TripDoc>(Collections.TRIPS, [])).filter((t) =>
    inRange(t.serviceDate, input.fromDate, input.toDate),
  );

  const ledger = (await deps.store.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [])).filter(
    (e) => inRange(e.businessDate, input.fromDate, input.toDate),
  );
  const totals = sumLedger(ledger);

  const payments = (await deps.store.query<PaymentDoc>(Collections.PAYMENTS, [])).filter((p) =>
    inRange(dayOf(p.createdAt), input.fromDate, input.toDate),
  );
  const succeeded = payments.filter((p) => p.status === PaymentStatus.SUCCESSFUL).length;
  const failed = payments.filter((p) => p.status === PaymentStatus.FAILED).length;

  const parcels = (await deps.store.query<ParcelDoc>(Collections.PARCELS, [])).filter((p) =>
    inRange(dayOf(p.lastEventAt), input.fromDate, input.toDate),
  );

  return {
    operatorsActive: operators.length,
    buses: buses.length,
    activeTrips: trips.filter(
      (t) => t.status === TripStatus.IN_TRANSIT || t.status === TripStatus.BOARDING,
    ).length,
    ticketsSold: ledger.filter(
      (e) => e.entryType === LedgerEntryType.GROSS_RECEIPT && e.bookingId !== null,
    ).length,
    grossBookingValueMinor: totals.grossMinor,
    commissionRevenueMinor: totals.commissionMinor,
    parcelVolume: parcels.length,
    paymentSuccessRatePct: pct(succeeded, succeeded + failed),
    failedTransactions: failed,
  };
}

// ------------------------------------------------------------------ transactions

export async function listTransactions(deps: Deps, ctx: ServiceCtx, input: ListTransactionsInput) {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const pageSize = input.pageSize ?? 25;
  const cursor = input.cursor ?? null;

  const rows = (
    await deps.store.query<PaymentDoc>(Collections.PAYMENTS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
    ])
  )
    .filter((p) => (input.status ? p.status === input.status : true))
    .filter((p) => (input.fromDate ? dayOf(p.createdAt) >= input.fromDate : true))
    .filter((p) => (input.toDate ? dayOf(p.createdAt) <= input.toDate : true))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const start = cursor ? rows.findIndex((p) => p.id === cursor) + 1 : 0;
  const slice = rows.slice(start, start + pageSize);
  const nextCursor = start + pageSize < rows.length ? (slice.at(-1)?.id ?? null) : null;

  return {
    rows: slice.map((p) => ({
      paymentId: p.id,
      paymentReference: p.paymentReference,
      createdAt: new Date(ms(p.createdAt)).toISOString(),
      purpose: p.purpose,
      method: p.method,
      status: p.status,
      amountMinor: p.amountMinor,
      providerTransactionId: p.providerTransactionId,
      bookingReference: p.bookingId,
      trackingNumber: p.parcelId,
      isMock: p.isMock,
    })),
    page: { nextCursor },
  };
}

// ------------------------------------------------------------------ settlements

export async function generateSettlement(
  deps: Deps,
  ctx: ServiceCtx,
  input: GenerateSettlementInput,
) {
  const scope = resolveTenant(ctx.actor);
  if (!ctx.actor.isPlatform && scope.operatorId !== input.operatorId) {
    throw new AppError(AppErrorCode.TENANT_MISMATCH, 'Not permitted for this operator');
  }
  if (input.periodStart > input.periodEnd) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'periodStart must not be after periodEnd');
  }
  const today = lusakaDateKey(deps.clock.now());
  // H7: no open periods; sales would keep landing in a statement that is being paid.
  if (SETTLEMENT_REJECT_OPEN_PERIODS && input.periodEnd >= today) {
    throw new AppError(
      AppErrorCode.VALIDATION_FAILED,
      'A settlement period must end before today (Africa/Lusaka)',
      undefined,
      { periodEnd: [`Must be before ${today}`] },
    );
  }

  const id = settlementId(input.operatorId, input.periodStart, input.periodEnd);
  const now = nowOf(deps);

  return deps.store.runTransaction(async (tx) => {
    const existing = await tx.get<SettlementStatementDoc>(Collections.SETTLEMENT_STATEMENTS, id);
    if (existing && existing.status === SettlementStatus.CONFIRMED) {
      return { id, netPayableMinor: existing.netPayableMinor };
    }
    // H7: periods of one operator never overlap, so no ledger day is paid twice.
    if (SETTLEMENT_REJECT_OVERLAPS) {
      const others = await tx.query<SettlementStatementDoc>(Collections.SETTLEMENT_STATEMENTS, [
        { field: 'operatorId', op: '==', value: input.operatorId },
      ]);
      const clash = others.find(
        (o) =>
          o.id !== id &&
          (o.status === SettlementStatus.ISSUED || o.status === SettlementStatus.CONFIRMED) &&
          o.periodStart <= input.periodEnd &&
          input.periodStart <= o.periodEnd,
      );
      if (clash) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'The period overlaps another settlement statement',
          { statementId: clash.id, periodStart: clash.periodStart, periodEnd: clash.periodEnd },
        );
      }
    }

    const totals = await periodTotals(tx, input.operatorId, input.periodStart, input.periodEnd);

    const doc: SettlementStatementDoc = {
      id,
      operatorId: input.operatorId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      grossMinor: totals.grossMinor,
      commissionMinor: totals.commissionMinor,
      bookingFeesMinor: totals.bookingFeesMinor,
      providerFeesMinor: totals.providerFeesMinor,
      refundsMinor: totals.refundsMinor,
      netPayableMinor: netPayableOf(totals),
      currency: 'ZMW',
      entryCount: totals.entryCount,
      status: SettlementStatus.ISSUED,
      confirmedBy: null,
      confirmedAt: null,
      externalPaymentReference: null,
      csvPath: null,
      notes: null,
      schemaVersion: 1,
      createdAt: existing?.createdAt ?? now,
      createdBy: existing?.createdBy ?? ctx.actor.uid,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };

    if (existing) {
      tx.set(Collections.SETTLEMENT_STATEMENTS, id, doc as unknown as Record<string, unknown>);
    } else {
      tx.create(Collections.SETTLEMENT_STATEMENTS, id, doc as unknown as Record<string, unknown>);
    }

    audit(tx, ctx, {
      action: 'reporting.generateSettlement',
      resourceType: 'settlementStatement',
      resourceId: id,
      operatorId: input.operatorId,
      crossTenant: ctx.actor.isPlatform,
      reason: `${input.periodStart}..${input.periodEnd}`,
      after: { netPayableMinor: doc.netPayableMinor, entryCount: doc.entryCount },
    });

    return { id, netPayableMinor: doc.netPayableMinor };
  });
}

/** Ledger totals of one operator for an inclusive businessDate range. */
async function periodTotals(
  tx: Pick<Tx, 'query'>,
  operatorId: string,
  from: string,
  to: string,
): Promise<LedgerTotals> {
  const ledger = (
    await tx.query<LedgerEntryDoc>(Collections.LEDGER_ENTRIES, [
      { field: 'operatorId', op: '==', value: operatorId },
      // Index: ledgerEntries (operatorId ASC, businessDate ASC).
      { field: 'businessDate', op: '>=', value: from },
      { field: 'businessDate', op: '<=', value: to },
    ])
  ).filter((e) => inRange(e.businessDate, from, to));
  return sumLedger(ledger);
}

export async function confirmSettlement(
  deps: Deps,
  ctx: ServiceCtx,
  input: ConfirmSettlementInput,
) {
  const now = nowOf(deps);

  return deps.store.runTransaction(async (tx) => {
    const statement = await tx.get<SettlementStatementDoc>(
      Collections.SETTLEMENT_STATEMENTS,
      input.statementId,
    );
    if (!statement) throw notFound('Settlement statement');
    assertCanAccessTenant(ctx.actor, statement.operatorId);

    if (statement.status === SettlementStatus.CONFIRMED) {
      return { id: statement.id, netPayableMinor: statement.netPayableMinor };
    }
    // H7: confirm only what the ledger still says; a stale statement must be regenerated.
    const totals = await periodTotals(
      tx,
      statement.operatorId,
      statement.periodStart,
      statement.periodEnd,
    );
    if (
      netPayableOf(totals) !== statement.netPayableMinor ||
      totals.entryCount !== statement.entryCount
    ) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'The ledger changed since this statement was issued; generate it again',
      );
    }

    tx.update(Collections.SETTLEMENT_STATEMENTS, statement.id, {
      status: SettlementStatus.CONFIRMED,
      confirmedBy: ctx.actor.uid,
      confirmedAt: now,
      externalPaymentReference: input.externalPaymentReference,
      notes: input.notes ?? null,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    } as unknown as Record<string, unknown>);

    audit(tx, ctx, {
      action: 'reporting.confirmSettlement',
      resourceType: 'settlementStatement',
      resourceId: statement.id,
      operatorId: statement.operatorId,
      reason: input.externalPaymentReference,
      before: { status: statement.status },
      after: { status: SettlementStatus.CONFIRMED },
    });

    return { id: statement.id, netPayableMinor: statement.netPayableMinor };
  });
}
