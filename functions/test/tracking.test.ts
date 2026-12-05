/**
 * Week 4: device registration, GPS ingestion and crew trip actions. Pure over the in-memory
 * store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';

// The mock GPS provider refuses production; the suite runs as the emulator.
process.env.FUNCTIONS_EMULATOR = 'true';
import {
  Collections,
  DeviceKind,
  RecordStatus,
  Role,
  TripEventType,
  TripStatus,
  type DeviceDoc,
  type TripDoc,
  type TripLocationDoc,
} from '@bus-it/shared';
import {
  DEFAULT_ETA_SPEED_KPH,
  estimateEta,
  getFleetOverview,
  publishLocations,
  registerDevice,
} from '../src/modules/tracking/service.js';
import { createMockGpsProvider, trackLengthMetres } from '../src/modules/tracking/gps-provider.js';
import {
  advanceTripStatus,
  completeTrip,
  reportDelay,
  startTrip,
} from '../src/modules/trips/service.js';
import { tripLocationHistoryPath } from '../src/lib/paths.js';
import { instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedTrip } from './helpers/week2.js';

let env: TestEnv;
const NOW_MS = Date.parse('2026-03-01T08:00:00.000Z');
const iso = (offsetMs: number): string => new Date(NOW_MS + offsetMs).toISOString();

const crew = () => actor(Role.CONDUCTOR, 'op1', 'crew1');
const manager = () => actor(Role.OPERATOR_ADMIN, 'op1', 'mgr1');

const device = (over: Partial<DeviceDoc> = {}): DeviceDoc => ({
  id: 'dev1',
  operatorId: 'op1',
  schemaVersion: 1,
  kind: DeviceKind.CREW_PHONE,
  assignedUid: 'crew1',
  platform: 'android',
  appVersion: '1.0.0',
  status: RecordStatus.ACTIVE,
  lastSeenAt: null,
  lastBatteryPct: null,
  createdAt: instant(new Date(NOW_MS)),
  createdBy: 'crew1',
  updatedAt: instant(new Date(NOW_MS)),
  updatedBy: 'crew1',
  ...over,
});

const point = (offsetMs: number, over: Record<string, unknown> = {}) => ({
  lat: -15.4167,
  lng: 28.2833,
  speedKph: 60,
  headingDeg: 90,
  accuracyM: 8,
  batteryPct: 80,
  recordedAt: iso(offsetMs),
  buffered: false,
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
});

describe('tracking-registerDevice', () => {
  it('creates a tenant-owned device assigned to the caller', async () => {
    const out = await registerDevice(env.deps, crew(), {
      deviceId: 'dev1',
      kind: DeviceKind.CREW_PHONE,
      platform: 'android',
      appVersion: '1.0.0',
    });

    expect(out).toEqual({ id: 'dev1' });
    const doc = env.store.peek<DeviceDoc>(Collections.DEVICES, 'dev1');
    expect(doc?.operatorId).toBe('op1');
    expect(doc?.assignedUid).toBe('crew1');
    expect(doc?.status).toBe(RecordStatus.ACTIVE);
    expect(env.store.all(Collections.AUDIT_LOGS)).toHaveLength(1);
  });

  it('refreshes an existing device instead of duplicating it', async () => {
    env.store.seed(Collections.DEVICES, 'dev1', device());
    await registerDevice(env.deps, crew(), {
      deviceId: 'dev1',
      kind: DeviceKind.CREW_PHONE,
      platform: 'android',
      appVersion: '1.2.0',
    });
    expect(env.store.all(Collections.DEVICES)).toHaveLength(1);
    expect(env.store.peek<DeviceDoc>(Collections.DEVICES, 'dev1')?.appVersion).toBe('1.2.0');
  });

  it("returns NOT_FOUND for another tenant's device id", async () => {
    env.store.seed(Collections.DEVICES, 'dev1', device({ operatorId: 'op2' }));
    const code = await codeOf(
      registerDevice(env.deps, crew(), {
        deviceId: 'dev1',
        kind: DeviceKind.CREW_PHONE,
        platform: 'android',
        appVersion: '1.0.0',
      }),
    );
    expect(code).toBe('NOT_FOUND');
  });
});

describe('tracking-publishLocations', () => {
  beforeEach(() => {
    env.store.seed(Collections.DEVICES, 'dev1', device());
    seedTrip(env.store, 't1', 'op1', {
      status: TripStatus.IN_TRANSIT,
      crewUids: ['crew1'],
      driverUid: 'crew1',
    });
  });

  it('accepts in-window fixes and writes the latest fix plus history', async () => {
    const out = await publishLocations(env.deps, crew(), {
      tripId: 't1',
      deviceId: 'dev1',
      points: [point(-60_000), point(-30_000)],
    });

    expect(out).toEqual({ accepted: 2, rejected: 0, latestUpdated: true });
    const latest = env.store.peek<TripLocationDoc>(Collections.TRIP_LOCATIONS, 't1');
    expect(latest?.recordedAt.toMillis()).toBe(NOW_MS - 30_000);
    expect(latest?.deviceId).toBe('dev1');
    expect(env.store.all(tripLocationHistoryPath('t1'))).toHaveLength(2);
  });

  it('rejects fixes too far in the future or beyond the backlog window', async () => {
    const out = await publishLocations(env.deps, crew(), {
      tripId: 't1',
      deviceId: 'dev1',
      points: [point(10 * 60_000), point(-25 * 60 * 60_000), point(-60_000)],
    });
    expect(out).toEqual({ accepted: 1, rejected: 2, latestUpdated: true });
  });

  it('is idempotent: replaying a batch keeps one history doc per fix', async () => {
    const batch = { tripId: 't1', deviceId: 'dev1', points: [point(-60_000)] };
    await publishLocations(env.deps, crew(), batch);
    await publishLocations(env.deps, crew(), batch);
    expect(env.store.all(tripLocationHistoryPath('t1'))).toHaveLength(1);
  });

  it('does not move the latest fix backwards when an older backlog arrives', async () => {
    await publishLocations(env.deps, crew(), {
      tripId: 't1',
      deviceId: 'dev1',
      points: [point(-30_000)],
    });
    const out = await publishLocations(env.deps, crew(), {
      tripId: 't1',
      deviceId: 'dev1',
      points: [point(-10 * 60_000)],
    });
    expect(out.latestUpdated).toBe(false);
    expect(
      env.store.peek<TripLocationDoc>(Collections.TRIP_LOCATIONS, 't1')?.recordedAt.toMillis(),
    ).toBe(NOW_MS - 30_000);
  });

  it('refuses GPS for a trip that is not trackable', async () => {
    env.store.seed(Collections.TRIPS, 't2', {
      ...(env.store.peek<TripDoc>(Collections.TRIPS, 't1') as TripDoc),
      id: 't2',
      status: TripStatus.SCHEDULED,
    });
    const code = await codeOf(
      publishLocations(env.deps, crew(), {
        tripId: 't2',
        deviceId: 'dev1',
        points: [point(-60_000)],
      }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });

  it("refuses another user's device unless the caller manages trips", async () => {
    env.store.seed(Collections.DEVICES, 'dev1', device({ assignedUid: 'someone-else' }));
    const code = await codeOf(
      publishLocations(env.deps, crew(), {
        tripId: 't1',
        deviceId: 'dev1',
        points: [point(-60_000)],
      }),
    );
    expect(code).toBe('NOT_ASSIGNED_TO_TRIP');

    const out = await publishLocations(env.deps, manager(), {
      tripId: 't1',
      deviceId: 'dev1',
      points: [point(-60_000)],
    });
    expect(out.accepted).toBe(1);
  });

  it('returns NOT_FOUND for another tenant trip', async () => {
    seedTrip(env.store, 't9', 'op2', { status: TripStatus.IN_TRANSIT });
    const code = await codeOf(
      publishLocations(env.deps, crew(), {
        tripId: 't9',
        deviceId: 'dev1',
        points: [point(-60_000)],
      }),
    );
    expect(code).toBe('NOT_FOUND');
  });
});

describe('tracking-getFleetOverview', () => {
  it('lists trackable trips with their latest fix and marks missing fixes stale', async () => {
    seedTrip(env.store, 't1', 'op1', { status: TripStatus.IN_TRANSIT });
    seedTrip(env.store, 't2', 'op1', { status: TripStatus.SCHEDULED });
    env.store.seed(Collections.TRIP_LOCATIONS, 't1', {
      tripId: 't1',
      deviceId: 'dev1',
      operatorId: 'op1',
      position: { latitude: -15.4, longitude: 28.3 },
      geohash: 'kt',
      speedKph: 72,
      headingDeg: 90,
      accuracyM: 8,
      batteryPct: 80,
      recordedAt: instant(new Date(NOW_MS - 60_000)),
      receivedAt: instant(new Date(NOW_MS - 60_000)),
      tripStatus: TripStatus.IN_TRANSIT,
      isPublic: true,
      distanceRemainingKm: null,
      etaAt: null,
    });

    const out = await getFleetOverview(env.deps, manager(), {});
    expect(out.vehicles).toHaveLength(1);
    expect(out.vehicles[0]).toMatchObject({
      tripId: 't1',
      lat: -15.4,
      lng: 28.3,
      speedKph: 72,
      stale: false,
    });
    expect(out.generatedAt).toBe(new Date(NOW_MS).toISOString());
  });

  it('marks a trip with no fix as stale and omits its position', async () => {
    seedTrip(env.store, 't1', 'op1', { status: TripStatus.DEPARTED });
    const out = await getFleetOverview(env.deps, manager(), {});
    expect(out.vehicles[0]).toMatchObject({ tripId: 't1', lat: null, lng: null, stale: true });
  });

  it("never returns another tenant's trips", async () => {
    seedTrip(env.store, 't9', 'op2', { status: TripStatus.IN_TRANSIT });
    const out = await getFleetOverview(env.deps, manager(), {});
    expect(out.vehicles).toHaveLength(0);
  });
});

describe('trips Week 4 crew actions', () => {
  beforeEach(() => {
    seedTrip(env.store, 't1', 'op1', {
      status: TripStatus.SCHEDULED,
      crewUids: ['crew1'],
      driverUid: 'crew1',
    });
  });

  it('starts boarding, advances to in transit and arrives', async () => {
    expect((await startTrip(env.deps, crew(), { tripId: 't1', deviceId: 'dev1' })).status).toBe(
      TripStatus.BOARDING,
    );
    expect(
      (
        await advanceTripStatus(env.deps, crew(), {
          tripId: 't1',
          deviceId: 'dev1',
          toStatus: 'DEPARTED',
        })
      ).status,
    ).toBe(TripStatus.DEPARTED);
    expect(
      (
        await advanceTripStatus(env.deps, crew(), {
          tripId: 't1',
          deviceId: 'dev1',
          toStatus: 'IN_TRANSIT',
        })
      ).status,
    ).toBe(TripStatus.IN_TRANSIT);
    const arrived = await advanceTripStatus(env.deps, crew(), {
      tripId: 't1',
      deviceId: 'dev1',
      toStatus: 'ARRIVED',
    });
    expect(arrived.status).toBe(TripStatus.ARRIVED);
    expect(env.store.peek<TripDoc>(Collections.TRIPS, 't1')?.arrivedAt).not.toBeNull();
  });

  it('completes an arrived trip and hides it from public search', async () => {
    env.store.seed(Collections.TRIPS, 't1', {
      ...(env.store.peek<TripDoc>(Collections.TRIPS, 't1') as TripDoc),
      status: TripStatus.ARRIVED,
    });
    const out = await completeTrip(env.deps, crew(), { tripId: 't1', deviceId: 'dev1' });
    expect(out.status).toBe(TripStatus.COMPLETED);
    expect(env.store.peek<TripDoc>(Collections.TRIPS, 't1')?.isPublic).toBe(false);
  });

  it('rejects an illegal transition', async () => {
    const code = await codeOf(completeTrip(env.deps, crew(), { tripId: 't1', deviceId: 'dev1' }));
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });

  it('refuses a crew member who is not assigned to the trip', async () => {
    const code = await codeOf(
      startTrip(env.deps, actor(Role.CONDUCTOR, 'op1', 'crew2'), {
        tripId: 't1',
        deviceId: 'dev2',
      }),
    );
    expect(code).toBe('NOT_ASSIGNED_TO_TRIP');
  });

  it('lets a manager act on any trip in the tenant', async () => {
    const out = await startTrip(env.deps, manager(), { tripId: 't1', deviceId: 'dev1' });
    expect(out.status).toBe(TripStatus.BOARDING);
  });

  it('records a delay and appends a DELAY_REPORTED event', async () => {
    await startTrip(env.deps, crew(), { tripId: 't1', deviceId: 'dev1' });
    await reportDelay(env.deps, crew(), {
      tripId: 't1',
      delayMinutes: 25,
      reason: 'Fuel stop at Kapiri',
    });
    expect(env.store.peek<TripDoc>(Collections.TRIPS, 't1')?.delayMinutes).toBe(25);
    const events = env.store.all<{ type: string }>(`trips/t1/tripEvents`);
    expect(events.some((e) => e.type === TripEventType.DELAY_REPORTED)).toBe(true);
  });

  it('refuses a delay on a completed trip', async () => {
    env.store.seed(Collections.TRIPS, 't1', {
      ...(env.store.peek<TripDoc>(Collections.TRIPS, 't1') as TripDoc),
      status: TripStatus.COMPLETED,
    });
    const code = await codeOf(
      reportDelay(env.deps, crew(), { tripId: 't1', delayMinutes: 5, reason: 'Late' }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });
});

describe('estimateEta', () => {
  it('returns straight-line distance and a rounded-up ETA', () => {
    const out = estimateEta(
      { lat: -15.4167, lng: 28.2833 },
      { lat: -12.9587, lng: 28.6366 },
      NOW_MS,
    );
    expect(out.distanceMetres).toBeGreaterThan(270_000);
    expect(out.distanceMetres).toBeLessThan(290_000);
    expect(out.speedKph).toBe(DEFAULT_ETA_SPEED_KPH);
    expect(out.etaMinutes).toBe(Math.ceil(out.distanceMetres / 1000));
    expect(out.etaAt.toMillis()).toBe(NOW_MS + out.etaMinutes * 60_000);
  });

  it('falls back to the default speed when the bus is effectively parked', () => {
    const out = estimateEta({ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }, NOW_MS, 1);
    expect(out.speedKph).toBe(DEFAULT_ETA_SPEED_KPH);
    expect(out.etaMinutes).toBe(2);
  });

  it('never reports a zero-minute ETA for a non-zero distance', () => {
    const out = estimateEta({ lat: 0, lng: 0 }, { lat: 0, lng: 0.0001 }, NOW_MS);
    expect(out.distanceMetres).toBeGreaterThan(0);
    expect(out.etaMinutes).toBe(1);
  });
});

describe('mock GPS provider', () => {
  const LUSAKA = { lat: -15.4167, lng: 28.2833 };
  const NDOLA = { lat: -12.9587, lng: 28.6366 };

  it('produces evenly spaced fixes between the two points', () => {
    const provider = createMockGpsProvider();
    const fixes = provider.fixes({
      from: LUSAKA,
      to: NDOLA,
      startMs: NOW_MS,
      endMs: NOW_MS + 10 * 60_000,
      intervalSeconds: 60,
    });
    expect(fixes).toHaveLength(11);
    expect(fixes[0]?.recordedAtMs).toBe(NOW_MS);
    expect(fixes.at(-1)?.recordedAtMs).toBe(NOW_MS + 10 * 60_000);
    expect(fixes[0]?.lat).toBeCloseTo(LUSAKA.lat, 5);
    expect(fixes.at(-1)?.lat).toBeCloseTo(NDOLA.lat, 5);
  });

  it('reports a heading and a draining battery', () => {
    const fixes = createMockGpsProvider().fixes({
      from: LUSAKA,
      to: NDOLA,
      startMs: NOW_MS,
      endMs: NOW_MS + 60 * 60_000,
      intervalSeconds: 600,
    });
    expect(fixes[0]?.headingDeg).toBeGreaterThanOrEqual(0);
    expect(fixes[0]?.headingDeg).toBeLessThan(360);
    expect(fixes.at(-1)?.batteryPct).toBeLessThan(fixes[0]?.batteryPct ?? 100);
  });

  it('refuses to construct in production', () => {
    const saved = process.env.FUNCTIONS_EMULATOR;
    delete process.env.FUNCTIONS_EMULATOR;
    process.env.BUSIT_ENV = 'production';
    try {
      expect(() => createMockGpsProvider()).toThrow(/disabled in production/);
    } finally {
      process.env.FUNCTIONS_EMULATOR = saved ?? 'true';
      delete process.env.BUSIT_ENV;
    }
  });

  it('measures the straight-line track length', () => {
    expect(trackLengthMetres(LUSAKA, NDOLA)).toBeGreaterThan(270_000);
  });
});
