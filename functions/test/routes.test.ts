import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  Role,
  type CityDoc,
  type RouteDoc,
  type StationDoc,
} from '@bus-it/shared';
import * as routes from '../src/modules/routes/service.js';
import { buildRouteStops } from '../src/modules/routes/route-builder.js';
import { GeoValue } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedCity, seedOperator, seedStation } from './helpers/fixtures.js';

let env: TestEnv;
const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1', 'admin1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin2');
const platform = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'super');

const stop = (
  stopId: string,
  stationId: string,
  at: number,
  km: number,
  board = true,
  alight = true,
) => ({
  stopId,
  stationId,
  arrivalOffsetMinutes: at,
  departureOffsetMinutes: at,
  distanceFromOriginKm: km,
  allowBoarding: board,
  allowAlighting: alight,
});

const routeDef = (over: Record<string, unknown> = {}) => ({
  code: 'LSK-NDL',
  name: 'Lusaka to Ndola',
  stops: [
    stop('s1', 'st-lsk', 0, 0, true, false),
    stop('s2', 'st-kab', 120, 140),
    stop('s3', 'st-ndl', 300, 320, false, true),
  ],
  fares: [
    { fromStopId: 's1', toStopId: 's3', amountMinor: 25000 },
    { fromStopId: 's1', toStopId: 's2', amountMinor: 12000 },
    { fromStopId: 's2', toStopId: 's3', amountMinor: 15000 },
  ],
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedCity(env.store, 'lusaka');
  seedCity(env.store, 'kabwe');
  seedCity(env.store, 'ndola');
  seedStation(env.store, 'st-lsk', 'lusaka', 'op1');
  seedStation(env.store, 'st-kab', 'kabwe', null); // shared
  seedStation(env.store, 'st-ndl', 'ndola', 'op1');
  seedStation(env.store, 'st-foreign', 'ndola', 'op2');
});

describe('cities', () => {
  const city = {
    id: 'chingola',
    name: 'Chingola',
    province: 'Copperbelt',
    countryCode: 'ZM',
    location: { lat: -12.5, lng: 27.9 },
    isPopular: false,
    status: 'ACTIVE' as const,
  };
  it('platform upserts a city with geohash; operators cannot', async () => {
    await routes.upsertCity(env.deps, platform(), city);
    const doc = env.store.peek<CityDoc>(Collections.CITIES, 'chingola')!;
    expect(doc.geohash).toHaveLength(9);
    expect(doc.location).toBeInstanceOf(GeoValue);
    await routes.upsertCity(env.deps, platform(), { ...city, name: 'Chingola Town' });
    expect(env.store.peek<CityDoc>(Collections.CITIES, 'chingola')).toMatchObject({
      name: 'Chingola Town',
      createdBy: 'super',
    });
    expect(env.store.audits().map((a) => a.action)).toEqual([
      'routes.createCity',
      'routes.updateCity',
    ]);
    expect(await codeOf(routes.upsertCity(env.deps, admin1(), city))).toBe(
      AppErrorCode.PERMISSION_DENIED,
    );
  });
});

describe('stations', () => {
  const st = (over: Record<string, unknown> = {}) =>
    ({
      shared: false,
      code: 'KIT',
      name: 'Kitwe Main',
      cityId: 'ndola',
      address: 'x',
      location: { lat: -12.8, lng: 28.2 },
      isBoardingPoint: true,
      isParcelCounter: false,
      ...over,
    }) as never;

  it('operator station code is unique per operator, shared codes are global', async () => {
    await routes.createStation(env.deps, admin1(), st());
    expect(await codeOf(routes.createStation(env.deps, admin1(), st({ code: 'kit' })))).toBe(
      AppErrorCode.DUPLICATE_CODE,
    );
    await expect(routes.createStation(env.deps, admin2(), st())).resolves.toBeTruthy();
    await routes.createStation(env.deps, platform(), st({ shared: true, code: 'KIT' }));
    expect(env.store.has(Collections.UNIQUE_KEYS, 'stationCode__global__KIT')).toBe(true);
    expect(
      await codeOf(routes.createStation(env.deps, platform(), st({ shared: true, code: 'KIT' }))),
    ).toBe(AppErrorCode.DUPLICATE_CODE);
  });

  it('only the platform creates shared stations; the city must exist', async () => {
    expect(await codeOf(routes.createStation(env.deps, admin1(), st({ shared: true })))).toBe(
      AppErrorCode.PERMISSION_DENIED,
    );
    expect(await codeOf(routes.createStation(env.deps, admin1(), st({ cityId: 'atlantis' })))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });

  it('operators cannot edit other tenants or shared stations; platform edits shared ones', async () => {
    expect(
      await codeOf(
        routes.updateStation(env.deps, admin2(), { stationId: 'st-lsk', name: 'x' } as never),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
    expect(
      await codeOf(
        routes.updateStation(env.deps, admin1(), { stationId: 'st-kab', name: 'x' } as never),
      ),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    await routes.updateStation(env.deps, platform(), {
      stationId: 'st-kab',
      name: 'Kabwe Central',
    } as never);
    expect(env.store.peek<StationDoc>(Collections.STATIONS, 'st-kab')?.name).toBe('Kabwe Central');
    await routes.updateStation(env.deps, admin1(), {
      stationId: 'st-lsk',
      name: 'Lusaka Intercity',
    } as never);
    expect(env.store.audits().at(-1)).toMatchObject({
      action: 'routes.updateStation',
      operatorId: 'op1',
      crossTenant: false,
    });
  });

  it('cannot deactivate a station used by an active route', async () => {
    await routes.createRoute(env.deps, admin1(), { route: routeDef() } as never);
    expect(
      await codeOf(
        routes.updateStation(env.deps, admin1(), {
          stationId: 'st-lsk',
          status: 'INACTIVE',
        } as never),
      ),
    ).toBe(AppErrorCode.RESOURCE_IN_USE);
    await routes.updateStation(env.deps, admin1(), { stationId: 'st-lsk', name: 'ok' } as never);
  });
});

describe('routes and fares', () => {
  it('creates a route resolving cities, distance, duration, fares in ngwee', async () => {
    const { id } = await routes.createRoute(env.deps, admin1(), { route: routeDef() } as never);
    const doc = env.store.peek<RouteDoc>(Collections.ROUTES, id)!;
    expect(doc).toMatchObject({
      operatorId: 'op1',
      originCityId: 'lusaka',
      destinationCityId: 'ndola',
      distanceKm: 320,
      durationMinutes: 300,
      currency: 'ZMW',
      status: 'ACTIVE',
      stationIds: ['st-lsk', 'st-kab', 'st-ndl'],
    });
    expect(doc.stops.map((s) => [s.seq, s.cityId])).toEqual([
      [0, 'lusaka'],
      [1, 'kabwe'],
      [2, 'ndola'],
    ]);
    expect(doc.fares.find((f) => f.fromStopId === 's1' && f.toStopId === 's3')?.amountMinor).toBe(
      25000,
    );
    expect(env.store.has(Collections.UNIQUE_KEYS, 'routeCode__op1__LSKNDL')).toBe(true);
    expect(env.store.audits()[0]).toMatchObject({
      action: 'routes.createRoute',
      operatorId: 'op1',
    });
  });

  it('rejects stations of another operator (NOT_FOUND) and duplicate codes per operator only', async () => {
    const bad = routeDef({
      stops: [
        stop('s1', 'st-lsk', 0, 0, true, false),
        stop('s2', 'st-foreign', 100, 100, false, true),
      ],
      fares: [{ fromStopId: 's1', toStopId: 's2', amountMinor: 100 }],
    });
    expect(await codeOf(routes.createRoute(env.deps, admin1(), { route: bad } as never))).toBe(
      AppErrorCode.NOT_FOUND,
    );
    await routes.createRoute(env.deps, admin1(), { route: routeDef() } as never);
    expect(
      await codeOf(
        routes.createRoute(env.deps, admin1(), { route: routeDef({ code: 'lsk ndl' }) } as never),
      ),
    ).toBe(AppErrorCode.DUPLICATE_CODE);
    // same code at another operator, using its own stations
    seedStation(env.store, 'st2-a', 'lusaka', 'op2');
    seedStation(env.store, 'st2-b', 'ndola', 'op2');
    const other = routeDef({
      stops: [stop('s1', 'st2-a', 0, 0, true, false), stop('s2', 'st2-b', 200, 300, false, true)],
      fares: [{ fromStopId: 's1', toStopId: 's2', amountMinor: 20000 }],
    });
    await expect(
      routes.createRoute(env.deps, admin2(), { route: other } as never),
    ).resolves.toBeTruthy();
  });

  it('update changes stops/fares and re-points the code key; other tenants get NOT_FOUND', async () => {
    const { id } = await routes.createRoute(env.deps, admin1(), { route: routeDef() } as never);
    expect(
      await codeOf(
        routes.updateRoute(env.deps, admin2(), { routeId: id, route: routeDef() } as never),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
    const updated = routeDef({
      code: 'LSK-NDL2',
      fares: [{ fromStopId: 's1', toStopId: 's3', amountMinor: 27500 }],
    });
    await routes.updateRoute(env.deps, admin1(), { routeId: id, route: updated } as never);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'routeCode__op1__LSKNDL')).toBe(false);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'routeCode__op1__LSKNDL2')).toBe(true);
    expect(env.store.peek<RouteDoc>(Collections.ROUTES, id)?.fares).toEqual([
      { fromStopId: 's1', toStopId: 's3', amountMinor: 27500 },
    ]);
  });

  it('platform acts per targetOperatorId and the audit is cross-tenant; status change is audited with reason', async () => {
    const { id } = await routes.createRoute(env.deps, platform(), {
      targetOperatorId: 'op1',
      route: routeDef(),
    } as never);
    expect(env.store.audits()[0]).toMatchObject({ crossTenant: true, operatorId: 'op1' });
    await routes.setRouteStatus(env.deps, platform(), {
      targetOperatorId: 'op1',
      routeId: id,
      status: 'INACTIVE',
      reason: 'seasonal',
    } as never);
    expect(env.store.peek<RouteDoc>(Collections.ROUTES, id)?.status).toBe('INACTIVE');
    expect(env.store.audits().at(-1)).toMatchObject({
      reason: 'seasonal',
      before: { status: 'ACTIVE' },
      after: { status: 'INACTIVE' },
    });
    // routes are never deleted
    expect(env.store.has(Collections.ROUTES, id)).toBe(true);
    // wrong tenant target
    expect(
      await codeOf(
        routes.setRouteStatus(env.deps, platform(), {
          targetOperatorId: 'op2',
          routeId: id,
          status: 'ACTIVE',
          reason: 'oops',
        } as never),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
  });

  it('buildRouteStops rejects inactive or missing stations', () => {
    const stations = new Map<string, StationDoc | null>([['a', null]]);
    expect(() => buildRouteStops({ stops: [stop('s1', 'a', 0, 0)] }, stations, 'op1')).toThrow(
      /not found/i,
    );
  });
});
