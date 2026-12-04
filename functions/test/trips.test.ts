import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  Role,
  TripStatus,
  type SeatHoldDoc,
  type TripDoc,
} from '@bus-it/shared';
import * as trips from '../src/modules/trips/service.js';
import { tripSeatsPath } from '../src/lib/paths.js';
import { Instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator, seedStaff } from './helpers/fixtures.js';
import { DEPARTURE_ISO, seedBus, seedLayout, seedRoute, seedTrip } from './helpers/week2.js';

let env: TestEnv;
const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1', 'admin-op1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin-op2');
const superAdmin = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'super');

const tripInput = (over: Record<string, unknown> = {}) => ({
  routeId: 'r1',
  busId: 'b1',
  driverUid: null,
  conductorUid: null,
  departureAt: DEPARTURE_ISO,
  publish: false,
  idempotencyKey: crypto.randomUUID(),
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedLayout(env.store, 'l1', 'op1', 4);
  seedLayout(env.store, 'l2', 'op2', 4);
  seedBus(env.store, 'b1', 'op1', 'l1');
  seedBus(env.store, 'b2', 'op1', 'l1');
  seedBus(env.store, 'b9', 'op2', 'l2');
  seedRoute(env.store, 'r1', 'op1');
  seedStaff(env.store, 'drv1', Role.DRIVER, 'op1');
  seedStaff(env.store, 'con1', Role.CONDUCTOR, 'op1');
});

describe('trips-createTrip', () => {
  it('creates a DRAFT trip with a fare snapshot and search keys', async () => {
    const out = await trips.createTrip(env.deps, admin1(), tripInput());
    expect(out.status).toBe(TripStatus.DRAFT);
    const doc = env.store.peek<TripDoc>(Collections.TRIPS, out.id)!;
    expect(doc).toMatchObject({ operatorId: 'op1', serviceDate: '2026-03-02', isPublic: false });
    expect(doc.fares).toHaveLength(3);
    expect(doc.fromFareMinor).toBe(12_000);
    expect(doc.searchKeys).toContain('lusaka__ndola__2026-03-02');
    expect(env.store.audits().map((a) => a.action)).toContain('trips.createTrip');
  });

  it('publishes on creation and materialises one seat per layout seat', async () => {
    const out = await trips.createTrip(env.deps, admin1(), tripInput({ publish: true }));
    expect(out.status).toBe(TripStatus.SCHEDULED);
    const seats = env.store.all(tripSeatsPath(out.id));
    expect(seats).toHaveLength(16);
    expect(seats[0]).toMatchObject({ status: 'AVAILABLE', version: 0 });
    const doc = env.store.peek<TripDoc>(Collections.TRIPS, out.id)!;
    expect(doc).toMatchObject({ isPublic: true, seatsAvailable: 16, seatsBooked: 0 });
  });

  it('rejects publishing without a bus', async () => {
    expect(
      await codeOf(trips.createTrip(env.deps, admin1(), tripInput({ busId: null, publish: true }))),
    ).toBe(AppErrorCode.VALIDATION_FAILED);
  });

  it('rejects an overlapping bus assignment (schedule lock)', async () => {
    await trips.createTrip(env.deps, admin1(), tripInput());
    const code = await codeOf(trips.createTrip(env.deps, admin1(), tripInput()));
    expect(code).toBe(AppErrorCode.BUS_SCHEDULE_CONFLICT);
    expect(env.store.all(Collections.TRIPS)).toHaveLength(1);
  });

  it('rejects an overlapping crew assignment', async () => {
    await trips.createTrip(env.deps, admin1(), tripInput({ driverUid: 'drv1' }));
    const code = await codeOf(
      trips.createTrip(env.deps, admin1(), tripInput({ busId: 'b2', driverUid: 'drv1' })),
    );
    expect(code).toBe(AppErrorCode.CREW_SCHEDULE_CONFLICT);
  });

  it('allows a non-overlapping trip after the turnaround window', async () => {
    await trips.createTrip(env.deps, admin1(), tripInput());
    // Trip occupies 04:00-08:00Z + 60 min turnaround; 09:00Z is clear.
    await expect(
      trips.createTrip(env.deps, admin1(), tripInput({ departureAt: '2026-03-02T09:00:00.000Z' })),
    ).resolves.toMatchObject({ status: TripStatus.DRAFT });
  });

  it('writes schedule locks for the bus and crew', async () => {
    await trips.createTrip(env.deps, admin1(), tripInput({ driverUid: 'drv1' }));
    expect(env.store.has(Collections.SCHEDULE_LOCKS, 'BUS__b1')).toBe(true);
    expect(env.store.has(Collections.SCHEDULE_LOCKS, 'CREW__drv1')).toBe(true);
  });

  it('is tenant isolated and audits platform cross-tenant access', async () => {
    expect(
      await codeOf(trips.createTrip(env.deps, admin1(), tripInput({ targetOperatorId: 'op2' }))),
    ).toBe(AppErrorCode.TENANT_MISMATCH);
    const out = await trips.createTrip(
      env.deps,
      superAdmin(),
      tripInput({ targetOperatorId: 'op1' }),
    );
    expect(env.store.peek<TripDoc>(Collections.TRIPS, out.id)?.operatorId).toBe('op1');
    expect(env.store.audits()[0]).toMatchObject({ crossTenant: true });
  });

  it('rejects a route of another operator with NOT_FOUND', async () => {
    expect(await codeOf(trips.createTrip(env.deps, admin2(), tripInput({ routeId: 'r1' })))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });

  it('rejects crew that is not an active driver of the operator', async () => {
    seedStaff(env.store, 'drv2', Role.DRIVER, 'op2');
    expect(
      await codeOf(trips.createTrip(env.deps, admin1(), tripInput({ driverUid: 'drv2' }))),
    ).toBe(AppErrorCode.NOT_FOUND);
    expect(
      await codeOf(trips.createTrip(env.deps, admin1(), tripInput({ driverUid: 'con1' }))),
    ).toBe(AppErrorCode.NOT_FOUND);
  });

  it('is idempotent for the same key and request', async () => {
    const input = tripInput();
    const a = await trips.createTrip(env.deps, admin1(), input);
    const b = await trips.createTrip(env.deps, admin1(), input);
    expect(b.id).toBe(a.id);
    expect(env.store.all(Collections.TRIPS)).toHaveLength(1);
  });
});

describe('trips-bulkCreateTrips', () => {
  const bulkInput = (over: Record<string, unknown> = {}) => ({
    routeId: 'r1',
    busId: 'b1',
    driverUid: null,
    conductorUid: null,
    departureLocalTime: '06:00',
    dates: ['2026-03-02', '2026-03-03'],
    publish: false,
    idempotencyKey: crypto.randomUUID(),
    ...over,
  });

  it('creates one trip per date', async () => {
    const out = await trips.bulkCreateTrips(env.deps, admin1(), bulkInput());
    expect(out.created).toHaveLength(2);
    expect(out.conflicts).toHaveLength(0);
    expect(env.store.all(Collections.TRIPS)).toHaveLength(2);
  });

  it('reports per-date conflicts without failing the other dates', async () => {
    seedTrip(env.store, 'existing', 'op1', {
      departureAt: new Instant(Date.parse('2026-03-03T04:00:00.000Z')),
      arrivalEta: new Instant(Date.parse('2026-03-03T08:00:00.000Z')),
    });
    const out = await trips.bulkCreateTrips(env.deps, admin1(), bulkInput());
    expect(out.created).toHaveLength(1);
    expect(out.conflicts).toEqual([
      { date: '2026-03-03', appCode: AppErrorCode.BUS_SCHEDULE_CONFLICT },
    ]);
  });
});

describe('trips-publishTrip', () => {
  it('publishes a draft and is idempotent on re-publish', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput());
    const first = await trips.publishTrip(env.deps, admin1(), { tripId: id });
    expect(first).toEqual({ id, status: TripStatus.SCHEDULED });
    const seatsAfterFirst = env.store.all(tripSeatsPath(id)).length;
    expect(seatsAfterFirst).toBe(16);

    const second = await trips.publishTrip(env.deps, admin1(), { tripId: id });
    expect(second).toEqual({ id, status: TripStatus.SCHEDULED });
    expect(env.store.all(tripSeatsPath(id))).toHaveLength(seatsAfterFirst);
    expect(env.store.peek<TripDoc>(Collections.TRIPS, id)).toMatchObject({
      isPublic: true,
      seatsAvailable: 16,
    });
  });

  it('marks the seat layout in use', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput());
    await trips.publishTrip(env.deps, admin1(), { tripId: id });
    expect(env.store.peek(Collections.SEAT_LAYOUTS, 'l1')).toMatchObject({ inUse: true });
  });

  it('rejects an invalid state transition', async () => {
    seedTrip(env.store, 'cancelled', 'op1', { status: TripStatus.CANCELLED });
    expect(await codeOf(trips.publishTrip(env.deps, admin1(), { tripId: 'cancelled' }))).toBe(
      AppErrorCode.INVALID_STATE_TRANSITION,
    );
  });

  it('is tenant isolated', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput());
    expect(await codeOf(trips.publishTrip(env.deps, admin2(), { tripId: id }))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });
});

describe('trips-cancelTrip', () => {
  it('cancels, releases active holds and writes an outbox event', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput({ publish: true }));
    env.store.seed(Collections.SEAT_HOLDS, 'h1', {
      id: 'h1',
      operatorId: 'op1',
      tripId: id,
      holderUid: 'cust1',
      channel: 'ONLINE',
      seatLabels: ['1A'],
      boardingStopId: 's1',
      alightingStopId: 's3',
      status: 'ACTIVE',
      createdAt: new Instant(Date.parse('2026-03-01T08:00:00Z')),
      expiresAt: new Instant(Date.parse('2026-03-01T08:10:00Z')),
      maxExpiresAt: new Instant(Date.parse('2026-03-01T08:15:00Z')),
      extended: false,
      bookingId: null,
      releasedAt: null,
      releaseReason: null,
      ttlAt: new Instant(Date.parse('2026-03-31T08:00:00Z')),
    });
    env.store.seed(tripSeatsPath(id), '1A', {
      ...(env.store.peek(tripSeatsPath(id), '1A') as Record<string, unknown>),
      status: 'HELD',
      holdId: 'h1',
    });

    const out = await trips.cancelTrip(env.deps, admin1(), { tripId: id, reason: 'bus breakdown' });
    expect(out.status).toBe(TripStatus.CANCELLED);
    expect(env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, 'h1')).toMatchObject({
      status: 'RELEASED',
      releaseReason: 'TRIP_CANCELLED',
    });
    expect(env.store.peek(tripSeatsPath(id), '1A')).toMatchObject({ status: 'AVAILABLE' });
    expect(env.store.all(Collections.OUTBOX_EVENTS).map((e) => e.type)).toContain('TRIP_CANCELLED');
  });

  it('rejects cancelling a completed trip', async () => {
    seedTrip(env.store, 'done', 'op1', { status: TripStatus.COMPLETED });
    expect(
      await codeOf(trips.cancelTrip(env.deps, admin1(), { tripId: 'done', reason: 'too late' })),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
  });

  it('is idempotent when already cancelled', async () => {
    seedTrip(env.store, 'cancelled', 'op1', { status: TripStatus.CANCELLED });
    await expect(
      trips.cancelTrip(env.deps, admin1(), { tripId: 'cancelled', reason: 'again' }),
    ).resolves.toEqual({ id: 'cancelled', status: TripStatus.CANCELLED });
  });
});

describe('trips-updateTrip and trips-assignResources', () => {
  it('reschedules and re-keys the search index', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput());
    await trips.updateTrip(env.deps, admin1(), {
      tripId: id,
      departureAt: '2026-03-05T04:00:00.000Z',
    });
    const doc = env.store.peek<TripDoc>(Collections.TRIPS, id)!;
    expect(doc.serviceDate).toBe('2026-03-05');
    expect(doc.searchKeys).toContain('lusaka__ndola__2026-03-05');
  });

  it('rejects rescheduling a departed trip', async () => {
    seedTrip(env.store, 'departed', 'op1', { status: TripStatus.DEPARTED });
    expect(
      await codeOf(
        trips.updateTrip(env.deps, admin1(), {
          tripId: 'departed',
          departureAt: '2026-03-05T04:00:00.000Z',
        }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
  });

  it('rejects a bus change that would drop materialised seats', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput({ publish: true }));
    seedLayout(env.store, 'small', 'op1', 1);
    seedBus(env.store, 'b3', 'op1', 'small');
    expect(
      await codeOf(trips.assignResources(env.deps, admin1(), { tripId: id, busId: 'b3' })),
    ).toBe(AppErrorCode.RESOURCE_IN_USE);
  });

  it('assigns crew and records a trip event', async () => {
    const { id } = await trips.createTrip(env.deps, admin1(), tripInput());
    await trips.assignResources(env.deps, admin1(), { tripId: id, driverUid: 'drv1' });
    const doc = env.store.peek<TripDoc>(Collections.TRIPS, id)!;
    expect(doc.driverUid).toBe('drv1');
    expect(doc.crewUids).toEqual(['drv1']);
    expect(env.store.all(`trips/${id}/tripEvents`).map((e) => e.type)).toContain('CREW_ASSIGNED');
  });
});

describe('trips-searchTrips', () => {
  it('returns only public, bookable trips and no PII', async () => {
    seedTrip(env.store, 't1', 'op1');
    seedTrip(env.store, 't2', 'op1', { isPublic: false });
    seedTrip(env.store, 't3', 'op1', { status: TripStatus.DRAFT });
    const out = await trips.searchTrips(env.deps, {
      fromCityId: 'lusaka',
      toCityId: 'ndola',
      date: '2026-03-02',
      passengers: 1,
      sort: 'DEPARTURE',
    });
    expect(out.results.map((r) => r.tripId)).toEqual(['t1']);
    const [result] = out.results;
    expect(result).toMatchObject({
      boardingStopId: 's1',
      alightingStopId: 's3',
      fareMinor: 25_000,
      currency: 'ZMW',
      durationMinutes: 240,
    });
    expect(Object.keys(result ?? {})).not.toContain('passengers');
  });

  it('filters by price and sorts by price', async () => {
    seedTrip(env.store, 't1', 'op1');
    seedTrip(env.store, 't2', 'op1', {
      departureAt: new Instant(Date.parse('2026-03-02T06:00:00.000Z')),
      arrivalEta: new Instant(Date.parse('2026-03-02T10:00:00.000Z')),
      fares: [{ fromStopId: 's1', toStopId: 's3', amountMinor: 20_000 }],
    });
    const cheap = await trips.searchTrips(env.deps, {
      fromCityId: 'lusaka',
      toCityId: 'ndola',
      date: '2026-03-02',
      passengers: 1,
      maxPriceMinor: 21_000,
      sort: 'PRICE',
    });
    expect(cheap.results.map((r) => r.tripId)).toEqual(['t2']);
  });

  it('excludes trips whose operator is not ACTIVE', async () => {
    seedOperator(env.store, 'op3', 'SUSPENDED' as never);
    seedTrip(env.store, 't9', 'op3');
    const out = await trips.searchTrips(env.deps, {
      fromCityId: 'lusaka',
      toCityId: 'ndola',
      date: '2026-03-02',
      passengers: 1,
      sort: 'DEPARTURE',
    });
    expect(out.results).toHaveLength(0);
  });
});
