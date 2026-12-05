/**
 * Week 3 — payments, ticketing, boarding.
 * DRAFT: shapes agreed in docs/API_SPECIFICATION.md; finalise when implementing.
 */
import { z } from 'zod';
import {
  BOARDING_REASON_VALUES,
  BOARDING_RESULT_VALUES,
  PAYMENT_PROVIDER_VALUES,
  PAYMENT_STATUS_VALUES,
  TICKET_STATUS_VALUES,
} from '../enums.js';
import {
  amountMinor,
  docId,
  idempotencyKey,
  isoDateTime,
  phoneE164,
  reason,
  targetOperatorId,
} from './common.js';

// ---- payments
export const initiatePaymentInput = z
  .strictObject({
    bookingId: docId.optional(),
    parcelId: docId.optional(),
    provider: z.enum(PAYMENT_PROVIDER_VALUES).exclude(['CASH_COUNTER']),
    payerMsisdn: phoneE164,
    idempotencyKey,
  })
  .refine(
    (v) => Boolean(v.bookingId) !== Boolean(v.parcelId),
    'Exactly one of bookingId or parcelId',
  );
export type InitiatePaymentInput = z.infer<typeof initiatePaymentInput>;
export const paymentStatusOutput = z.object({
  paymentId: docId,
  paymentReference: z.string(),
  status: z.enum(PAYMENT_STATUS_VALUES),
  amountMinor,
  currency: z.literal('ZMW'),
  /** Customer-facing instruction, e.g. "Approve the prompt on your phone". */
  instruction: z.string().nullable(),
  bookingId: docId.nullable(),
  parcelId: docId.nullable(),
});
export type PaymentStatusOutput = z.infer<typeof paymentStatusOutput>;
export const getPaymentStatusInput = z.strictObject({ paymentId: docId });

export const requestRefundInput = z.strictObject({
  targetOperatorId,
  paymentId: docId,
  amountMinor: amountMinor.optional(),
  reason,
  idempotencyKey,
});
export const decideRefundInput = z.strictObject({
  targetOperatorId,
  refundId: docId,
  approve: z.boolean(),
  reason,
});
export const resolvePaymentExceptionInput = z.strictObject({
  targetOperatorId,
  bookingId: docId,
  resolution: z.enum(['REFUND', 'REBOOK_SAME_SEATS', 'REBOOK_OTHER_SEATS']),
  seatLabels: z.array(z.string()).max(6).optional(),
  reason,
});
/**
 * payments-payCashRefund: a cashier pays out an APPROVED cash refund from their OPEN shift's
 * drawer (docs/adr/0020). Completes the refund and adds to the shift's `cashRefundsMinor`.
 */
export const payCashRefundInput = z.strictObject({
  refundId: docId,
  idempotencyKey,
});
/**
 * payments-mockCompletePayment: emulator/dev only; throws MOCK_PROVIDER_FORBIDDEN in production.
 * Only the payer (or the booking's customer) and platform staff may drive it, and only for a
 * payment created with provider MOCK.
 */
export const mockCompletePaymentInput = z.strictObject({
  paymentId: docId,
  outcome: z.enum(['SUCCESS', 'FAILED']),
  amountMinorOverride: amountMinor.optional(),
  delaySeconds: z.number().int().min(0).max(900).default(0),
});

// ---- ticketing
export const ticketView = z.object({
  ticketId: docId,
  ticketNumber: z.string(),
  bookingReference: z.string(),
  operatorName: z.string(),
  passengerName: z.string(),
  fromCityName: z.string(),
  toCityName: z.string(),
  boardingStationName: z.string(),
  departureAt: isoDateTime,
  seatLabel: z.string(),
  busRegistration: z.string().nullable(),
  amountPaidMinor: amountMinor,
  currency: z.literal('ZMW'),
  status: z.enum(TICKET_STATUS_VALUES),
  qrToken: z.string(),
});
export const getTicketInput = z.strictObject({ ticketId: docId });
export const retrieveTicketsInput = z.strictObject({
  bookingReference: z.string().trim().toUpperCase().min(6).max(16),
});
export const retrieveTicketsOutput = z.object({ tickets: z.array(ticketView) });
export const getTicketPdfInput = z.strictObject({ ticketId: docId });
export const signedUrlOutput = z.object({ url: z.string().url(), expiresAt: isoDateTime });
export const reprintTicketInput = z.strictObject({ ticketId: docId, reason });

// ---- boarding
export const validateScanInput = z.strictObject({
  tripId: docId,
  qrToken: z.string().min(10).max(1024),
  stopId: z.string().nullable(),
  deviceId: docId,
  scannedAt: isoDateTime,
});
export type ValidateScanInput = z.infer<typeof validateScanInput>;
export const validateScanOutput = z.object({
  result: z.enum(BOARDING_RESULT_VALUES),
  reason: z.enum(BOARDING_REASON_VALUES),
  ticketId: docId.nullable(),
  seatLabel: z.string().nullable(),
  /** First name + last initial only. */
  passengerDisplayName: z.string().nullable(),
  boardedAt: isoDateTime.nullable(),
  boardingEventId: docId.nullable(),
});
export type ValidateScanOutput = z.infer<typeof validateScanOutput>;
export const manualBoardInput = z.strictObject({
  tripId: docId,
  ticketId: docId,
  deviceId: docId,
  note: z.string().trim().min(3).max(300),
});
export const getManifestInput = z.strictObject({ targetOperatorId, tripId: docId });
export const manifestEntry = z.object({
  ticketId: docId,
  ticketNumber: z.string(),
  seatLabel: z.string(),
  passengerName: z.string(),
  boardingStopId: z.string(),
  alightingStopId: z.string(),
  status: z.enum(TICKET_STATUS_VALUES),
});
export const getManifestOutput = z.object({
  tripId: docId,
  entries: z.array(manifestEntry),
  boardedCount: z.number().int(),
  totalCount: z.number().int(),
});
export const designateOfflineDeviceInput = z.strictObject({
  tripId: docId,
  deviceId: docId,
  replaceExisting: z.boolean().default(false),
});
export const downloadOfflineManifestInput = z.strictObject({ tripId: docId, deviceId: docId });
export const downloadOfflineManifestOutput = z.object({
  tripId: docId,
  manifestVersion: z.number().int(),
  issuedAt: isoDateTime,
  validUntil: isoDateTime,
  entries: z.array(manifestEntry),
  /** BIM1 token signing sha256 of the canonical entries JSON + tripId + version. */
  manifestSignature: z.string(),
  publicKeys: z.array(z.object({ kid: z.string(), publicKey: z.string() })),
});
export const offlineBoardingEvent = z.strictObject({
  deviceSeq: z.number().int().nonnegative(),
  ticketId: docId.nullable(),
  qrToken: z.string().max(1024).nullable(),
  result: z.enum(BOARDING_RESULT_VALUES),
  reason: z.enum(BOARDING_REASON_VALUES),
  stopId: z.string().nullable(),
  scannedAt: isoDateTime,
  note: z.string().max(300).nullable().default(null),
});
export const syncOfflineEventsInput = z.strictObject({
  tripId: docId,
  deviceId: docId,
  manifestVersion: z.number().int(),
  events: z.array(offlineBoardingEvent).min(1).max(200),
});
export const syncOfflineEventsOutput = z.object({
  accepted: z.number().int(),
  duplicates: z.number().int(),
  conflicts: z.array(
    z.object({ deviceSeq: z.number().int(), ticketId: docId.nullable(), reason: z.string() }),
  ),
});
