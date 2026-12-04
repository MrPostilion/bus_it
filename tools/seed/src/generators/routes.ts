/** Generator: 10 routes with stops, fares in ngwee (money helpers), route unique keys. */
import {
  Collections,
  UniqueKeyKind,
  assertMinor,
  multiplyMinor,
  type FareRule,
  type RouteDoc,
  type RouteStop,
} from '@bus-it/shared';
import { audited, putTop, type SeedContext } from '../support.js';
import { stationIdFor } from './cities.js';
import { OPERATOR_SPECS } from './operators.js';
import { putUniqueKey } from './unique-keys.js';

interface RouteSpec {
  op: string;
  code: string;
  name: string;
  /** [cityId, cumulative road km from origin]. Distances are approximate. */
  stops: ReadonlyArray<readonly [string, number]>;
}

/** Approximate road distances; for demo only. */
export const ROUTE_SPECS: readonly RouteSpec[] = [
  {
    op: 'sunrise',
    code: 'LSK-NDL',
    name: 'Lusaka - Ndola',
    stops: [
      ['lusaka', 0],
      ['kabwe', 140],
      ['ndola', 320],
    ],
  },
  {
    op: 'sunrise',
    code: 'LSK-LVG',
    name: 'Lusaka - Livingstone',
    stops: [
      ['lusaka', 0],
      ['livingstone', 470],
    ],
  },
  {
    op: 'sunrise',
    code: 'LVG-LSK',
    name: 'Livingstone - Lusaka',
    stops: [
      ['livingstone', 0],
      ['lusaka', 470],
    ],
  },
  {
    op: 'lynx',
    code: 'LSK-KTW',
    name: 'Lusaka - Kitwe',
    stops: [
      ['lusaka', 0],
      ['kabwe', 140],
      ['ndola', 320],
      ['kitwe', 380],
    ],
  },
  {
    op: 'lynx',
    code: 'LSK-SLZ',
    name: 'Lusaka - Solwezi',
    stops: [
      ['lusaka', 0],
      ['kabwe', 140],
      ['kitwe', 380],
      ['chingola', 450],
      ['solwezi', 650],
    ],
  },
  {
    op: 'lynx',
    code: 'LSK-CHG',
    name: 'Lusaka - Chingola',
    stops: [
      ['lusaka', 0],
      ['kabwe', 140],
      ['ndola', 320],
      ['kitwe', 380],
      ['chingola', 450],
    ],
  },
  {
    op: 'lynx',
    code: 'NDL-KTW',
    name: 'Ndola - Kitwe',
    stops: [
      ['ndola', 0],
      ['kitwe', 60],
    ],
  },
  {
    op: 'meridian',
    code: 'LSK-CHP',
    name: 'Lusaka - Chipata',
    stops: [
      ['lusaka', 0],
      ['chipata', 570],
    ],
  },
  {
    op: 'meridian',
    code: 'LSK-KSM',
    name: 'Lusaka - Kasama',
    stops: [
      ['lusaka', 0],
      ['kabwe', 140],
      ['kasama', 850],
    ],
  },
  {
    op: 'meridian',
    code: 'LSK-MNG',
    name: 'Lusaka - Mongu',
    stops: [
      ['lusaka', 0],
      ['mongu', 600],
    ],
  },
];

const AVERAGE_SPEED_KMH = 62;
const DWELL_MINUTES = 15;
const FARE_ROUNDING_MINOR = 500; // K5
const MIN_FARE_MINOR = 3000; // K30

/** Segment fare in ngwee: km * per-km rate, rounded to the nearest K5, floor K30. */
export function segmentFareMinor(km: number, ratePerKmMinor: number): number {
  const raw = multiplyMinor(ratePerKmMinor, km);
  const rounded = Math.round(raw / FARE_ROUNDING_MINOR) * FARE_ROUNDING_MINOR;
  return assertMinor(Math.max(MIN_FARE_MINOR, rounded));
}

export const routeId = (opKey: string, code: string): string => `rt-${opKey}-${code.toLowerCase()}`;

export function generateRoutes(ctx: SeedContext): void {
  for (const spec of ROUTE_SPECS) {
    const op = OPERATOR_SPECS.find((o) => o.key === spec.op);
    if (!op) throw new Error(`Unknown operator ${spec.op}`);
    const last = spec.stops.length - 1;

    const stops: RouteStop[] = spec.stops.map(([cityId, km], i) => {
      const arrival =
        i === 0 ? 0 : Math.round((km * 60) / AVERAGE_SPEED_KMH) + DWELL_MINUTES * (i - 1);
      const departure = i === 0 || i === last ? arrival : arrival + DWELL_MINUTES;
      return {
        stopId: `s${i + 1}`,
        seq: i,
        stationId: stationIdFor(cityId),
        cityId,
        arrivalOffsetMinutes: arrival,
        departureOffsetMinutes: departure,
        distanceFromOriginKm: km,
        allowBoarding: i !== last,
        allowAlighting: i !== 0,
      };
    });

    const fares: FareRule[] = [];
    for (let i = 0; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        const from = stops[i]!;
        const to = stops[j]!;
        fares.push({
          fromStopId: from.stopId,
          toStopId: to.stopId,
          amountMinor: segmentFareMinor(
            to.distanceFromOriginKm - from.distanceFromOriginKm,
            op.ratePerKmMinor,
          ),
        });
      }
    }

    const id = routeId(spec.op, spec.code);
    const first = stops[0]!;
    const final = stops[last]!;
    const route: RouteDoc = {
      id,
      operatorId: op.id,
      code: spec.code,
      name: spec.name,
      originCityId: first.cityId,
      destinationCityId: final.cityId,
      stops,
      stationIds: [...new Set(stops.map((st) => st.stationId))],
      distanceKm: final.distanceFromOriginKm,
      durationMinutes: final.arrivalOffsetMinutes,
      fares,
      currency: 'ZMW',
      status: 'ACTIVE',
      ...audited(),
    };
    putTop(ctx, Collections.ROUTES, id, route);
    putUniqueKey(ctx, UniqueKeyKind.ROUTE_CODE, op.id, spec.code, Collections.ROUTES, id, op.id);
  }
}
