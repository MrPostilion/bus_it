/**
 * Tracking module service: device registration, GPS ingestion and fleet overview (Week 4).
 *
 * Rules enforced here: tenant from AuthContext only; a device belongs to exactly one operator
 * and one assigned user; GPS is accepted only while the trip is trackable
 * (`TRACKABLE_TRIP_STATUSES`); fixes outside the clock-skew/backlog window are rejected rather
 * than silently stored; the latest fix is only overwritten by a newer one, so an offline
 * backlog drain cannot move the map backwards.
 */
import type { z } from 'zod';
import {
  AppErrorCode,
  Collections,
  Permission,
  RecordStatus,
  TRACKABLE_TRIP_STATUSES,
  encodeGeohash,
  haversineMetres,
  type DeviceDoc,
  type LatLng,
  type LocationPointDoc,
  type TripDoc,
  type TripLocationDoc,
} from '@bus-it/shared';
import type {
  fleetOverviewInput,
  publishLocationsInput,
  registerDeviceInput,
} from '@bus-it/shared';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { tripLocationHistoryPath } from '../../lib/paths.js';
import {
  assertOperatorActive,
  audit,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  type Deps,
  type ServiceCtx,
} from '../../lib/service-kit.js';
import { geoValue, instant, type Instant } from '../../lib/store.js';
export type RegisterDeviceInput = z.infer<typeof registerDeviceInput>;
export type PublishLocationsInput = z.infer<typeof publishLocationsInput>;
export type FleetOverviewInput = z.infer<typeof fleetOverviewInput>;

/** Fixes stamped further than this into the future are rejected (device clock drift). */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
/** Fixes older than this are rejected; a longer backlog means the device was offline too long. */
export const MAX_BACKLOG_MS = 24 * 60 * 60_000;
/** History is TTL-deleted after this many days (docs/DATABASE_SCHEMA.md retention). */
export const HISTORY_TTL_DAYS = 30;

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Registers or refreshes a device for the calling user. Audited. */
export async function registerDevice(
  deps: Deps,
  ctx: ServiceCtx,
  input: RegisterDeviceInput,
): Promise<{ id: string }> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));

    const existing = await tx.get<DeviceDoc>(Collections.DEVICES, input.deviceId);
    if (existing && existing.operatorId !== scope.operatorId) throw notFound('Device');

    const fields = {
      kind: input.kind,
      assignedUid: ctx.actor.uid,
      platform: input.platform,
      appVersion: input.appVersion,
      status: RecordStatus.ACTIVE,
      lastSeenAt: now,
      lastBatteryPct: existing?.lastBatteryPct ?? null,
      fcmToken: input.fcmToken ?? null,
      operatorId: scope.operatorId,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };

    if (existing) {
      tx.update(Collections.DEVICES, input.deviceId, fields);
    } else {
      tx.create(Collections.DEVICES, input.deviceId, {
        ...fields,
        id: input.deviceId,
        createdAt: now,
        createdBy: ctx.actor.uid,
      });
    }

    audit(tx, ctx, {
      action: 'tracking.registerDevice',
      resourceType: 'device',
      resourceId: input.deviceId,
      operatorId: scope.operatorId,
      after: { kind: input.kind, platform: input.platform, appVersion: input.appVersion },
    });

    return { id: input.deviceId };
  });
}

export interface PublishLocationsResult {
  accepted: number;
  rejected: number;
  latestUpdated: boolean;
}

/**
 * Ingests a batch of fixes (up to 120, so an offline backlog drains in chunks).
 * Idempotent per (deviceId, recordedAt): a retried batch rewrites the same history ids.
 */
export async function publishLocations(
  deps: Deps,
  ctx: ServiceCtx,
  input: PublishLocationsInput,
): Promise<PublishLocationsResult> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const nowMs = now.toMillis();

    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    if (!TRACKABLE_TRIP_STATUSES.includes(trip.status)) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Trip is ${trip.status}; GPS is not accepted in this state`,
      );
    }

    const device = await getTenantDoc<DeviceDoc>(
      tx,
      Collections.DEVICES,
      input.deviceId,
      scope.operatorId,
      'Device',
    );
    if (device.status !== RecordStatus.ACTIVE) {
      throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Device is not active');
    }
    const mayManage = ctx.actor.permissions.has(Permission.TRIP_MANAGE);
    if (!mayManage && device.assignedUid !== ctx.actor.uid) {
      throw new AppError(AppErrorCode.NOT_ASSIGNED_TO_TRIP, 'Device is not assigned to this user');
    }

    const latest = await tx.get<TripLocationDoc>(Collections.TRIP_LOCATIONS, trip.id);

    const accepted = input.points
      .map((p) => ({ point: p, ms: Date.parse(p.recordedAt) }))
      .filter(
        ({ ms }) =>
          Number.isFinite(ms) && ms <= nowMs + MAX_CLOCK_SKEW_MS && ms >= nowMs - MAX_BACKLOG_MS,
      )
      .sort((a, b) => a.ms - b.ms);

    const rejected = input.points.length - accepted.length;

    for (const { point, ms } of accepted) {
      const doc: LocationPointDoc = {
        tripId: trip.id,
        deviceId: input.deviceId,
        operatorId: scope.operatorId,
        position: geoValue({ lat: point.lat, lng: point.lng }),
        geohash: encodeGeohash({ lat: point.lat, lng: point.lng }),
        speedKph: point.speedKph,
        headingDeg: point.headingDeg,
        accuracyM: point.accuracyM,
        batteryPct: point.batteryPct,
        recordedAt: instant(new Date(ms)),
        receivedAt: now,
        buffered: point.buffered,
        expiresAt: instant(new Date(nowMs + HISTORY_TTL_DAYS * 24 * 60 * 60_000)),
      };
      tx.set(tripLocationHistoryPath(trip.id), `${input.deviceId}_${ms}`, asDoc(doc));
    }

    const newest = accepted.at(-1);
    const latestMs = latest ? latest.recordedAt.toMillis() : -Infinity;
    const latestUpdated = newest !== undefined && newest.ms > latestMs;

    if (newest) {
      if (latestUpdated) {
        const doc: TripLocationDoc = {
          tripId: trip.id,
          deviceId: input.deviceId,
          operatorId: scope.operatorId,
          position: geoValue({ lat: newest.point.lat, lng: newest.point.lng }),
          geohash: encodeGeohash({ lat: newest.point.lat, lng: newest.point.lng }),
          speedKph: newest.point.speedKph,
          headingDeg: newest.point.headingDeg,
          accuracyM: newest.point.accuracyM,
          batteryPct: newest.point.batteryPct,
          recordedAt: instant(new Date(newest.ms)),
          receivedAt: now,
          tripStatus: trip.status,
          isPublic: trip.isPublic,
          distanceRemainingKm: null,
          etaAt: null,
        };
        tx.set(Collections.TRIP_LOCATIONS, trip.id, asDoc(doc));
      }
      tx.update(Collections.DEVICES, input.deviceId, {
        lastSeenAt: now,
        lastBatteryPct: newest.point.batteryPct,
        updatedAt: now,
      });
    }

    return { accepted: accepted.length, rejected, latestUpdated };
  });
}

/** A fix older than this is shown as stale on the fleet map. */
export const FLEET_STALE_AFTER_MS = 5 * 60_000;

export interface FleetVehicleRow {
  tripId: string;
  busRegistration: string;
  originCityId: string;
  destinationCityId: string;
  status: TripDoc['status'];
  departureAt: string;
  lat: number | null;
  lng: number | null;
  speedKph: number | null;
  recordedAt: string | null;
  stale: boolean;
}

export interface FleetOverviewResult {
  vehicles: FleetVehicleRow[];
  generatedAt: string;
}

/**
 * Live fleet map payload: every trackable trip in the tenant plus its latest fix (FR-TRK-005).
 * Trips without a fix are still returned so the map can show "no signal yet".
 */
export async function getFleetOverview(
  deps: Deps,
  ctx: ServiceCtx,
  input: FleetOverviewInput,
): Promise<FleetOverviewResult> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const nowMs = now.toMillis();
    assertOperatorActive(await loadOperator(tx, scope.operatorId));

    const trips = await tx.query<TripDoc>(Collections.TRIPS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'status', op: 'in', value: [...TRACKABLE_TRIP_STATUSES] },
    ]);

    const vehicles: FleetVehicleRow[] = [];
    for (const trip of trips) {
      const fix = await tx.get<TripLocationDoc>(Collections.TRIP_LOCATIONS, trip.id);
      const recordedMs = fix ? fix.recordedAt.toMillis() : null;
      vehicles.push({
        tripId: trip.id,
        busRegistration: trip.busRegistration ?? '',
        originCityId: trip.originCityId,
        destinationCityId: trip.destinationCityId,
        status: trip.status,
        departureAt: new Date(trip.departureAt.toMillis()).toISOString(),
        lat: fix ? fix.position.latitude : null,
        lng: fix ? fix.position.longitude : null,
        speedKph: fix?.speedKph ?? null,
        recordedAt: recordedMs === null ? null : new Date(recordedMs).toISOString(),
        stale: recordedMs === null || nowMs - recordedMs > FLEET_STALE_AFTER_MS,
      });
    }

    vehicles.sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    return { vehicles, generatedAt: new Date(nowMs).toISOString() };
  });
}

/** Assumed road speed when a trip has no recent fix to derive one from. */
export const DEFAULT_ETA_SPEED_KPH = 60;
/** Below this the estimate is meaningless (a parked bus), so the default is used instead. */
export const MIN_ETA_SPEED_KPH = 5;

export interface EtaEstimate {
  distanceMetres: number;
  speedKph: number;
  etaMinutes: number;
  etaAt: Instant;
}

/**
 * Straight-line distance and ETA to a destination (FR-TRK-004). Uses the shared haversine helper
 * and rounds the ETA up to whole minutes so a customer never sees "0 min" while still moving.
 */
export function estimateEta(
  from: LatLng,
  to: LatLng,
  nowMs: number,
  speedKph = DEFAULT_ETA_SPEED_KPH,
): EtaEstimate {
  const distanceMetres = Math.round(haversineMetres(from, to));
  const speed = speedKph >= MIN_ETA_SPEED_KPH ? speedKph : DEFAULT_ETA_SPEED_KPH;
  const etaMinutes = Math.ceil(distanceMetres / ((speed * 1000) / 60));
  return {
    distanceMetres,
    speedKph: speed,
    etaMinutes,
    etaAt: instant(new Date(nowMs + etaMinutes * 60_000)),
  };
}
