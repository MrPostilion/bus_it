/**
 * Week 5 — parcels.
 * DRAFT: finalise when implementing.
 */
import { z } from 'zod';
import {
  PARCEL_SCAN_ACTION_VALUES,
  PARCEL_STATUS_VALUES,
  PAYMENT_PROVIDER_VALUES,
} from '../enums.js';
import {
  amountMinor,
  docId,
  idempotencyKey,
  isoDateTime,
  nonEmptyText,
  phoneE164,
  reason,
  targetOperatorId,
} from './common.js';

export const trackingNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{8,20}$/);

const party = z.strictObject({ name: nonEmptyText(100), phoneE164 });

export const registerParcelInput = z.strictObject({
  sender: party,
  recipient: party,
  originStationId: docId,
  destinationStationId: docId,
  description: nonEmptyText(300),
  weightGrams: z.number().int().positive().max(200_000),
  dimensionsCm: z
    .strictObject({
      length: z.number().positive().max(500),
      width: z.number().positive().max(500),
      height: z.number().positive().max(500),
    })
    .nullable()
    .default(null),
  declaredValueMinor: amountMinor,
  chargeMinor: amountMinor,
  tripId: docId.nullable().default(null),
  handlingInstructions: z.string().trim().max(300).nullable().default(null),
  photoPath: z.string().max(300).nullable().default(null),
  externalMerchantReference: z.string().trim().max(64).nullable().default(null),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']),
  provider: z.enum(PAYMENT_PROVIDER_VALUES).optional(),
  payerMsisdn: phoneE164.optional(),
  idempotencyKey,
});
export type RegisterParcelInput = z.infer<typeof registerParcelInput>;
export const registerParcelOutput = z.object({
  parcelId: docId,
  trackingNumber: z.string(),
  status: z.enum(PARCEL_STATUS_VALUES),
  labelToken: z.string(),
  paymentId: docId.nullable(),
});

/** parcels-scanParcel: identify by label token or tracking number; action drives the transition. */
export const scanParcelInput = z
  .strictObject({
    labelToken: z.string().max(1024).optional(),
    trackingNumber: trackingNumber.optional(),
    action: z.enum(PARCEL_SCAN_ACTION_VALUES),
    stationId: docId.nullable().default(null),
    tripId: docId.nullable().default(null),
    deviceId: docId.optional(),
    location: z.strictObject({ lat: z.number(), lng: z.number() }).nullable().default(null),
    notes: z.string().trim().max(300).nullable().default(null),
    scannedAt: isoDateTime.optional(),
  })
  .refine(
    (v) => Boolean(v.labelToken) !== Boolean(v.trackingNumber),
    'Exactly one of labelToken or trackingNumber',
  );
export const scanParcelOutput = z.object({
  parcelId: docId,
  trackingNumber: z.string(),
  fromStatus: z.enum(PARCEL_STATUS_VALUES),
  toStatus: z.enum(PARCEL_STATUS_VALUES),
  eventId: docId,
});

export const assignParcelToTripInput = z.strictObject({
  targetOperatorId,
  parcelId: docId,
  tripId: docId.nullable(),
});
export const parcelManifestInput = z.strictObject({ targetOperatorId, tripId: docId });

/** Public tracking: restricted view (no names/phones). */
export const trackParcelInput = z.strictObject({ trackingNumber });
export const trackParcelOutput = z.object({
  trackingNumber: z.string(),
  status: z.enum(PARCEL_STATUS_VALUES),
  operatorName: z.string(),
  originCityName: z.string(),
  destinationCityName: z.string(),
  events: z.array(
    z.object({
      status: z.enum(PARCEL_STATUS_VALUES),
      at: isoDateTime,
      cityName: z.string().nullable(),
    }),
  ),
  /** Set only while LOADED / IN_TRANSIT; client subscribes to tripLocations/{tripId}. */
  liveTripId: docId.nullable(),
});

export const collectParcelInput = z.strictObject({
  parcelId: docId,
  otp: z.string().regex(/^\d{6}$/),
  collectorName: nonEmptyText(100),
  collectorIdType: z.enum(['NRC', 'PASSPORT', 'DRIVING_LICENCE', 'OTHER']).nullable().default(null),
  collectorIdLast4: z.string().trim().max(4).nullable().default(null),
  signaturePath: z.string().max(300).nullable().default(null),
  stationId: docId,
  idempotencyKey,
});
export const collectParcelOutput = z.object({ parcelId: docId, collectedAt: isoDateTime });
export const resendCollectionOtpInput = z.strictObject({ parcelId: docId });
export const cancelParcelInput = z.strictObject({
  targetOperatorId,
  parcelId: docId,
  reason,
  requestRefund: z.boolean().default(true),
});

export const assignParcelToTripOutput = z.object({
  parcelId: docId,
  tripId: docId.nullable(),
  status: z.enum(PARCEL_STATUS_VALUES),
});
export const parcelManifestOutput = z.object({
  tripId: docId,
  parcels: z.array(
    z.object({
      parcelId: docId,
      trackingNumber: z.string(),
      status: z.enum(PARCEL_STATUS_VALUES),
      destinationStationId: docId,
      recipientName: z.string(),
      weightGrams: z.number().int(),
    }),
  ),
});
export const resendCollectionOtpOutput = z.object({
  parcelId: docId,
  expiresAt: isoDateTime,
  sentToMasked: z.string(),
});
export const cancelParcelOutput = z.object({
  parcelId: docId,
  status: z.enum(PARCEL_STATUS_VALUES),
});
