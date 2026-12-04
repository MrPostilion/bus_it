/**
 * Week 2 — trips, inventory, bookings, cashier shifts.
 * DRAFT: shapes agreed in docs/API_SPECIFICATION.md; the module owner finalises them when
 * implementing. Changes must update the spec in the same PR.
 */
import { z } from 'zod';
import {
  BOOKING_STATUS_VALUES,
  PAYMENT_METHOD_VALUES,
  PAYMENT_PROVIDER_VALUES,
  TRIP_STATUS_VALUES,
} from '../enums.js';
import {
  amountMinor,
  docId,
  idResult,
  idempotencyKey,
  isoDate,
  isoDateTime,
  nonEmptyText,
  pageInfo,
  pageRequest,
  phoneE164,
  reason,
  slug,
  targetOperatorId,
  email,
} from './common.js';
import { seatLabel } from './fleet.js';

export const MAX_SEATS_PER_BOOKING = 6;

// ---- trips
export const createTripInput = z.strictObject({
  targetOperatorId,
  routeId: docId,
  busId: docId.nullable().default(null),
  driverUid: docId.nullable().default(null),
  conductorUid: docId.nullable().default(null),
  departureAt: isoDateTime,
  /** Overrides route fares for this trip only (snapshot). */
  fareOverrides: z
    .array(z.strictObject({ fromStopId: z.string(), toStopId: z.string(), amountMinor }))
    .max(500)
    .optional(),
  bookingOpensAt: isoDateTime.optional(),
  bookingClosesAt: isoDateTime.optional(),
  publish: z.boolean().default(false),
  idempotencyKey,
});
export type CreateTripInput = z.infer<typeof createTripInput>;
export const createTripOutput = idResult.extend({ status: z.enum(TRIP_STATUS_VALUES) });

export const bulkCreateTripsInput = z.strictObject({
  targetOperatorId,
  routeId: docId,
  busId: docId.nullable().default(null),
  driverUid: docId.nullable().default(null),
  conductorUid: docId.nullable().default(null),
  /** Local (Africa/Lusaka) departure time HH:mm applied to each date. */
  departureLocalTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  dates: z.array(isoDate).min(1).max(31),
  publish: z.boolean().default(false),
  idempotencyKey,
});
export const bulkCreateTripsOutput = z.object({
  created: z.array(docId),
  conflicts: z.array(z.object({ date: isoDate, appCode: z.string() })),
});

export const updateTripInput = z.strictObject({
  targetOperatorId,
  tripId: docId,
  departureAt: isoDateTime.optional(),
  bookingOpensAt: isoDateTime.optional(),
  bookingClosesAt: isoDateTime.optional(),
  delayMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
});
export const assignTripResourcesInput = z.strictObject({
  targetOperatorId,
  tripId: docId,
  busId: docId.nullable().optional(),
  driverUid: docId.nullable().optional(),
  conductorUid: docId.nullable().optional(),
});
export const publishTripInput = z.strictObject({ targetOperatorId, tripId: docId });
export const cancelTripInput = z.strictObject({ targetOperatorId, tripId: docId, reason });
export const tripStatusOutput = idResult.extend({ status: z.enum(TRIP_STATUS_VALUES) });

// ---- search (public)
export const searchTripsInput = z.strictObject({
  fromCityId: slug,
  toCityId: slug,
  /** Africa/Lusaka travel date. */
  date: isoDate,
  passengers: z.number().int().min(1).max(MAX_SEATS_PER_BOOKING).default(1),
  operatorIds: z.array(docId).max(10).optional(),
  departAfterLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  departBeforeLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  maxPriceMinor: amountMinor.optional(),
  sort: z.enum(['DEPARTURE', 'PRICE', 'DURATION']).default('DEPARTURE'),
});
export type SearchTripsInput = z.infer<typeof searchTripsInput>;
export const tripSearchResult = z.object({
  tripId: docId,
  operatorId: docId,
  operatorName: z.string(),
  operatorLogoUrl: z.string().nullable(),
  departureAt: isoDateTime,
  arrivalAt: isoDateTime,
  boardingStopId: z.string(),
  boardingStationName: z.string(),
  alightingStopId: z.string(),
  alightingStationName: z.string(),
  durationMinutes: z.number().int(),
  seatsAvailable: z.number().int(),
  fareMinor: amountMinor,
  currency: z.literal('ZMW'),
  busType: z.string().nullable(),
  amenities: z.array(z.string()),
});
export const searchTripsOutput = z.object({ results: z.array(tripSearchResult) });

// ---- inventory
export const holdSeatsInput = z.strictObject({
  tripId: docId,
  seatLabels: z.array(seatLabel).min(1).max(MAX_SEATS_PER_BOOKING),
  boardingStopId: z.string(),
  alightingStopId: z.string(),
  idempotencyKey,
});
export type HoldSeatsInput = z.infer<typeof holdSeatsInput>;
export const holdSeatsOutput = z.object({
  holdId: docId,
  expiresAt: isoDateTime,
  seatLabels: z.array(z.string()),
  fareMinorPerSeat: amountMinor,
  subtotalMinor: amountMinor,
});
export type HoldSeatsOutput = z.infer<typeof holdSeatsOutput>;
export const releaseHoldInput = z.strictObject({ holdId: docId });
export const blockSeatsInput = z.strictObject({
  targetOperatorId,
  tripId: docId,
  seatLabels: z.array(seatLabel).min(1).max(100),
  blocked: z.boolean(),
  reason,
});

// ---- bookings
export const passengerInput = z.strictObject({
  seatLabel,
  fullName: nonEmptyText(100),
  phoneE164: phoneE164.nullable().default(null),
  isChild: z.boolean().default(false),
});
export const contactInput = z.strictObject({
  name: nonEmptyText(100),
  phoneE164,
  email: email.nullable().default(null),
});

/** bookings-createBooking (online). Contact phone must equal the caller's verified phone. */
export const createBookingInput = z.strictObject({
  holdId: docId,
  passengers: z.array(passengerInput).min(1).max(MAX_SEATS_PER_BOOKING),
  contact: contactInput,
  idempotencyKey,
});
export type CreateBookingInput = z.infer<typeof createBookingInput>;
export const bookingSummary = z.object({
  bookingId: docId,
  bookingReference: z.string(),
  status: z.enum(BOOKING_STATUS_VALUES),
  totalMinor: amountMinor,
  bookingFeeMinor: amountMinor,
  currency: z.literal('ZMW'),
  expiresAt: isoDateTime,
  ticketIds: z.array(docId),
});
export const createBookingOutput = bookingSummary;

/** bookings-createCounterBooking: hold + book (+ cash confirm) in one transaction. Requires an open shift. */
export const createCounterBookingInput = z.strictObject({
  tripId: docId,
  boardingStopId: z.string(),
  alightingStopId: z.string(),
  passengers: z.array(passengerInput).min(1).max(MAX_SEATS_PER_BOOKING),
  contact: contactInput,
  paymentMethod: z.enum(PAYMENT_METHOD_VALUES).exclude(['CARD']),
  /** Required when paymentMethod = MOBILE_MONEY. */
  provider: z.enum(PAYMENT_PROVIDER_VALUES).optional(),
  payerMsisdn: phoneE164.optional(),
  cashTenderedMinor: amountMinor.optional(),
  idempotencyKey,
});
export const createCounterBookingOutput = bookingSummary.extend({
  paymentId: docId,
  changeDueMinor: amountMinor.nullable(),
});

export const getBookingInput = z.strictObject({ bookingId: docId });
/** Caller must be signed in with a verified phone equal to the booking contact phone. */
export const lookupBookingInput = z.strictObject({
  bookingReference: z.string().trim().toUpperCase().min(6).max(16),
});
export const cancelBookingInput = z.strictObject({
  targetOperatorId,
  bookingId: docId,
  reason,
  requestRefund: z.boolean().default(true),
});
export const listBookingsInput = pageRequest.extend({
  targetOperatorId,
  tripId: docId.optional(),
  status: z.enum(BOOKING_STATUS_VALUES).optional(),
  fromDate: isoDate.optional(),
  toDate: isoDate.optional(),
});
export const listBookingsOutput = z.object({ items: z.array(bookingSummary), page: pageInfo });

// ---- cashier shifts (module: payments)
export const openShiftInput = z.strictObject({
  stationId: docId,
  openingFloatMinor: amountMinor,
  idempotencyKey,
});
export const openShiftOutput = idResult;
export const closeShiftInput = z.strictObject({
  shiftId: docId,
  declaredCashMinor: amountMinor,
  notes: z.string().max(500).optional(),
});
export const closeShiftOutput = idResult.extend({
  expectedCashMinor: amountMinor,
  declaredCashMinor: amountMinor,
  varianceMinor: z.number().int(),
});
export const reconcileShiftInput = z.strictObject({
  targetOperatorId,
  shiftId: docId,
  notes: z.string().max(500).optional(),
});
