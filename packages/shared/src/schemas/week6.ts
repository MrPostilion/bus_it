/**
 * Week 6 — reporting, platform admin, settlements, audit, notifications, support.
 * DRAFT: finalise when implementing.
 */
import { z } from 'zod';
import { PAYMENT_METHOD_VALUES, PAYMENT_STATUS_VALUES, SALES_CHANNEL_VALUES } from '../enums.js';
import {
  amountMinor,
  docId,
  idResult,
  isoDate,
  isoDateTime,
  pageInfo,
  pageRequest,
  reason,
  targetOperatorId,
} from './common.js';

export const reportFilters = z.strictObject({
  targetOperatorId,
  fromDate: isoDate,
  toDate: isoDate,
  routeId: docId.optional(),
  busId: docId.optional(),
  tripId: docId.optional(),
  agentUid: docId.optional(),
  paymentMethod: z.enum(PAYMENT_METHOD_VALUES).optional(),
  channel: z.enum(SALES_CHANNEL_VALUES).optional(),
});
export type ReportFilters = z.infer<typeof reportFilters>;

export const operatorDashboardInput = z.strictObject({
  targetOperatorId,
  date: isoDate.optional(),
});
export const operatorDashboardOutput = z.object({
  date: isoDate,
  departuresToday: z.number().int(),
  activeBuses: z.number().int(),
  ticketsSold: z.number().int(),
  seatsAvailable: z.number().int(),
  occupancyPct: z.number(),
  ticketRevenueMinor: amountMinor,
  parcelRevenueMinor: amountMinor,
  cashMinor: amountMinor,
  digitalMinor: amountMinor,
  pendingPayments: z.number().int(),
  boardingProgress: z.array(
    z.object({ tripId: docId, boarded: z.number().int(), total: z.number().int() }),
  ),
  parcelsInTransit: z.number().int(),
  parcelsAwaitingCollection: z.number().int(),
});

export const salesReportInput = reportFilters.extend({ page: pageRequest.optional() });
export const salesReportRow = z.object({
  businessDate: isoDate,
  bookingReference: z.string(),
  tripId: docId,
  routeCode: z.string(),
  channel: z.enum(SALES_CHANNEL_VALUES),
  paymentMethod: z.enum(PAYMENT_METHOD_VALUES),
  agentUid: z.string().nullable(),
  grossMinor: amountMinor,
  commissionMinor: amountMinor,
  netMinor: z.number().int(),
});
export const salesReportOutput = z.object({
  rows: z.array(salesReportRow),
  totals: z.object({
    grossMinor: amountMinor,
    commissionMinor: amountMinor,
    netMinor: z.number().int(),
  }),
  page: pageInfo,
});
export const exportReportInput = reportFilters.extend({
  report: z.enum(['SALES', 'PASSENGERS', 'PARCELS', 'PAYMENTS', 'CASHIER_SHIFTS']),
});
export const exportReportOutput = z.object({
  url: z.string().url(),
  expiresAt: isoDateTime,
  rowCount: z.number().int(),
});

export const platformDashboardInput = z.strictObject({ fromDate: isoDate, toDate: isoDate });
export const platformDashboardOutput = z.object({
  operatorsActive: z.number().int(),
  buses: z.number().int(),
  activeTrips: z.number().int(),
  ticketsSold: z.number().int(),
  grossBookingValueMinor: amountMinor,
  commissionRevenueMinor: amountMinor,
  parcelVolume: z.number().int(),
  paymentSuccessRatePct: z.number(),
  failedTransactions: z.number().int(),
});
export const listTransactionsInput = pageRequest.extend({
  targetOperatorId,
  status: z.enum(PAYMENT_STATUS_VALUES).optional(),
  fromDate: isoDate.optional(),
  toDate: isoDate.optional(),
});
export const transactionRow = z.object({
  paymentId: docId,
  paymentReference: z.string(),
  createdAt: isoDateTime,
  purpose: z.enum(['BOOKING', 'PARCEL']),
  method: z.enum(PAYMENT_METHOD_VALUES),
  status: z.enum(PAYMENT_STATUS_VALUES),
  amountMinor: amountMinor,
  providerTransactionId: z.string().nullable(),
  bookingReference: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  isMock: z.boolean(),
});
export const listTransactionsOutput = z.object({
  rows: z.array(transactionRow),
  page: pageInfo,
});

export const generateSettlementInput = z.strictObject({
  operatorId: docId,
  periodStart: isoDate,
  periodEnd: isoDate,
});
export const confirmSettlementInput = z.strictObject({
  statementId: docId,
  externalPaymentReference: z.string().trim().min(3).max(64),
  notes: z.string().max(500).optional(),
});
export const settlementOutput = idResult.extend({ netPayableMinor: z.number().int() });

export const queryAuditLogsInput = pageRequest.extend({
  targetOperatorId,
  actorUid: docId.optional(),
  action: z.string().max(64).optional(),
  resourceType: z.string().max(64).optional(),
  resourceId: docId.optional(),
  fromAt: isoDateTime.optional(),
  toAt: isoDateTime.optional(),
});
export const auditLogRow = z.object({
  id: docId,
  at: isoDateTime,
  actorUid: z.string(),
  actorRole: z.string(),
  operatorId: docId.nullable(),
  crossTenant: z.boolean(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string(),
  reason: z.string().nullable(),
  correlationId: z.string(),
});
export const queryAuditLogsOutput = z.object({
  rows: z.array(auditLogRow),
  page: pageInfo,
});

export const registerPushTokenInput = z.strictObject({
  token: z.string().min(10).max(4096),
  platform: z.enum(['android', 'ios', 'web']),
  deviceId: docId.optional(),
});
export const retryNotificationInput = z.strictObject({ notificationId: docId, reason });

export const createSupportCaseInput = z.strictObject({
  targetOperatorId,
  subject: z.string().trim().min(3).max(200),
  relatedType: z.enum(['BOOKING', 'PAYMENT', 'PARCEL', 'TRIP', 'OTHER']),
  relatedId: docId.nullable().default(null),
  note: z.string().trim().min(1).max(2000),
});
