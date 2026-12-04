/** Week 2 seed helpers: seat layouts, buses, routes, trips and trip seats. */
import {
  Amenity,
  BusStatus,
  BusType,
  Collections,
  RecordStatus,
  SeatStatus,
  TripStatus,
  type BusDoc,
  type FareRule,
  type RouteDoc,
  type RouteStop,
  type SeatLayoutDoc,
  type TripDoc,
  type TripSeatDoc,
  type TripStop,
} from '@bus-it/shared';
import { Instant } from '../../src/lib/store.js';
import { standardLayout } from '../../src/modules/fleet/layout.js';
import { tripSeatsPath } from '../../src/lib/paths.js';
import type { MemoryStore } from './memory.js';

const T = new Instant(Date.parse('2026-01-01T00:00:00Z'));
const audited = {
  schemaVersion: 1,
  createdAt: T,
  createdBy: 'seed',
  updatedAt: T,
  updatedBy: 'seed',
};

export const DEPARTURE_ISO = '2026-03-02T04:00:00.000Z';
export const DEPARTURE_MS = Date.parse(DEPARTURE_ISO);

export function seedLayout(
  store: MemoryStore,
  id: string,
  operatorId: string,
  seatRows = 4,
): SeatLayoutDoc {
  const def = standardLayout({ name: '2x2', sides: [2, 2], seatRows });
  const labels = def.cells.filter((c) => c.type === 'SEAT').map((c) => c.seatLabel as string);
  const doc: SeatLayoutDoc = {
    id,
    operatorId,
    name: def.name,
    decks: def.decks,
    rows: def.rows,
    columns: def.columns,
    cells: def.cells,
    seatLabels: labels,
    seatCount: labels.length,
    version: 1,
    previousLayoutId: null,
    inUse: false,
    status: RecordStatus.ACTIVE,
    ...audited,
  };
  store.seed(Collections.SEAT_LAYOUTS, id, doc);
  return doc;
}

export function seedBus(
  store: MemoryStore,
  id: string,
  operatorId: string,
  layoutId: string,
  over: Partial<BusDoc> = {},
): BusDoc {
  const doc: BusDoc = {
    id,
    operatorId,
    registrationNumber: `ABC ${id}`,
    fleetNumber: `F-${id}`,
    make: 'Yutong',
    model: 'ZK',
    year: 2022,
    seatingCapacity: 16,
    seatLayoutId: layoutId,
    busType: BusType.LUXURY,
    amenities: [Amenity.WIFI],
    status: BusStatus.ACTIVE,
    defaultDriverUid: null,
    defaultConductorUid: null,
    photoPath: null,
    ...audited,
    ...over,
  };
  store.seed(Collections.BUSES, id, doc);
  return doc;
}

export const ROUTE_STOPS: RouteStop[] = [
  {
    stopId: 's1',
    seq: 0,
    stationId: 'st-lusaka',
    cityId: 'lusaka',
    arrivalOffsetMinutes: 0,
    departureOffsetMinutes: 0,
    distanceFromOriginKm: 0,
    allowBoarding: true,
    allowAlighting: false,
  },
  {
    stopId: 's2',
    seq: 1,
    stationId: 'st-kapiri',
    cityId: 'kapiri',
    arrivalOffsetMinutes: 120,
    departureOffsetMinutes: 130,
    distanceFromOriginKm: 200,
    allowBoarding: true,
    allowAlighting: true,
  },
  {
    stopId: 's3',
    seq: 2,
    stationId: 'st-ndola',
    cityId: 'ndola',
    arrivalOffsetMinutes: 240,
    departureOffsetMinutes: 240,
    distanceFromOriginKm: 400,
    allowBoarding: false,
    allowAlighting: true,
  },
];

export const ROUTE_FARES: FareRule[] = [
  { fromStopId: 's1', toStopId: 's2', amountMinor: 15_000 },
  { fromStopId: 's1', toStopId: 's3', amountMinor: 25_000 },
  { fromStopId: 's2', toStopId: 's3', amountMinor: 12_000 },
];

export function seedRoute(store: MemoryStore, id: string, operatorId: string): RouteDoc {
  const doc: RouteDoc = {
    id,
    operatorId,
    code: `R-${id}`,
    name: 'Lusaka to Ndola',
    originCityId: 'lusaka',
    destinationCityId: 'ndola',
    stops: ROUTE_STOPS,
    stationIds: ['st-lusaka', 'st-kapiri', 'st-ndola'],
    distanceKm: 400,
    durationMinutes: 240,
    fares: ROUTE_FARES,
    currency: 'ZMW',
    status: RecordStatus.ACTIVE,
    ...audited,
  };
  store.seed(Collections.ROUTES, id, doc);
  return doc;
}

export function tripStops(departureMs = DEPARTURE_MS): TripStop[] {
  return ROUTE_STOPS.map((s) => ({
    ...s,
    stationName: s.stationId,
    cityName: s.cityId,
    scheduledArrivalAt: new Instant(departureMs + s.arrivalOffsetMinutes * 60_000),
    scheduledDepartureAt: new Instant(departureMs + s.departureOffsetMinutes * 60_000),
  }));
}

export function seedTrip(
  store: MemoryStore,
  id: string,
  operatorId: string,
  over: Partial<TripDoc> = {},
): TripDoc {
  const departureMs = over.departureAt ? over.departureAt.toMillis() : DEPARTURE_MS;
  const doc: TripDoc = {
    id,
    operatorId,
    operatorName: `Operator ${operatorId}`,
    operatorLogoPath: null,
    routeId: 'r1',
    routeCode: 'R-1',
    originCityId: 'lusaka',
    destinationCityId: 'ndola',
    busId: 'b1',
    busRegistration: 'ABC 1',
    busType: BusType.LUXURY,
    amenities: [Amenity.WIFI],
    seatLayoutId: 'l1',
    seatCapacity: 16,
    departureAt: new Instant(departureMs),
    arrivalEta: new Instant(departureMs + 240 * 60_000),
    serviceDate: '2026-03-02',
    stops: tripStops(departureMs),
    fares: ROUTE_FARES,
    fromFareMinor: 12_000,
    currency: 'ZMW',
    driverUid: null,
    conductorUid: null,
    crewUids: [],
    status: TripStatus.SCHEDULED,
    isPublic: true,
    bookingOpensAt: new Instant(Date.parse('2026-01-01T00:00:00Z')),
    bookingClosesAt: new Instant(departureMs - 30 * 60_000),
    seatsAvailable: 16,
    seatsBooked: 0,
    searchKeys: ['lusaka__ndola__2026-03-02', 'lusaka__kapiri__2026-03-02'],
    offlineScanner: null,
    delayMinutes: 0,
    departedAt: null,
    arrivedAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    ...audited,
    ...over,
  };
  store.seed(Collections.TRIPS, id, doc);
  return doc;
}

export function seedSeats(
  store: MemoryStore,
  tripId: string,
  operatorId: string,
  labels: readonly string[],
  over: Partial<TripSeatDoc> = {},
): void {
  labels.forEach((seatLabel, i) => {
    const doc: TripSeatDoc = {
      tripId,
      operatorId,
      seatLabel,
      row: Math.floor(i / 4) + 1,
      col: i % 4,
      deck: 0,
      status: SeatStatus.AVAILABLE,
      holdId: null,
      holdExpiresAt: null,
      bookingId: null,
      ticketId: null,
      blockedReason: null,
      version: 0,
      updatedAt: T,
      ...over,
    };
    store.seed(tripSeatsPath(tripId), seatLabel, doc);
  });
}
