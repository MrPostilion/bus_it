/**
 * Week 4 — crew operations, tracking, devices.
 * DRAFT: finalise when implementing.
 */
import { z } from 'zod';
import { DEVICE_KIND_VALUES, TRIP_STATUS_VALUES } from '../enums.js';
import { docId, idResult, isoDateTime, latitude, longitude } from './common.js';

export const registerDeviceInput = z.strictObject({
  deviceId: docId,
  kind: z.enum(DEVICE_KIND_VALUES),
  platform: z.enum(['android', 'ios', 'web']),
  appVersion: z.string().max(32),
  fcmToken: z.string().max(4096).optional(),
});
export const registerDeviceOutput = idResult;

/** trips-startTrip / trips-advanceTripStatus / trips-completeTrip (crew, trip:operate, must be assigned). */
export const tripActionInput = z.strictObject({ tripId: docId, deviceId: docId });
export const advanceTripStatusInput = z.strictObject({
  tripId: docId,
  deviceId: docId,
  toStatus: z.enum(TRIP_STATUS_VALUES).extract(['BOARDING', 'DEPARTED', 'IN_TRANSIT', 'ARRIVED']),
});
export const reportDelayInput = z.strictObject({
  tripId: docId,
  delayMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60),
  reason: z.string().trim().min(3).max(300),
});

export const locationPointInput = z.strictObject({
  lat: latitude,
  lng: longitude,
  speedKph: z.number().min(0).max(250).nullable(),
  headingDeg: z.number().min(0).max(360).nullable(),
  accuracyM: z.number().min(0).max(10_000).nullable(),
  batteryPct: z.number().int().min(0).max(100).nullable(),
  recordedAt: isoDateTime,
  /** true when captured offline and uploaded later. */
  buffered: z.boolean().default(false),
});
export type LocationPointInput = z.infer<typeof locationPointInput>;
/** tracking-publishLocations: batch of up to 120 points (offline backlog drains in chunks). */
export const publishLocationsInput = z.strictObject({
  tripId: docId,
  deviceId: docId,
  points: z.array(locationPointInput).min(1).max(120),
});
export const publishLocationsOutput = z.object({
  accepted: z.number().int(),
  rejected: z.number().int(),
  latestUpdated: z.boolean(),
});
export const fleetOverviewInput = z.strictObject({ targetOperatorId: docId.optional() });

/** One row of the live fleet map: a trackable trip plus its latest fix, if any. */
export const fleetVehicle = z.object({
  tripId: docId,
  busRegistration: z.string(),
  originCityId: z.string(),
  destinationCityId: z.string(),
  status: z.enum(TRIP_STATUS_VALUES),
  departureAt: isoDateTime,
  lat: latitude.nullable(),
  lng: longitude.nullable(),
  speedKph: z.number().nullable(),
  recordedAt: isoDateTime.nullable(),
  /** true when the last fix is older than the staleness window. */
  stale: z.boolean(),
});
export type FleetVehicle = z.infer<typeof fleetVehicle>;
export const fleetOverviewOutput = z.object({
  vehicles: z.array(fleetVehicle),
  generatedAt: isoDateTime,
});
