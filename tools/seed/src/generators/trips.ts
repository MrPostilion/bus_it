/**
 * Generator: ~30 published trips, shaped exactly like trips made by `trips-createTrip` +
 * `trips-assignResources` + `trips-publishTrip` (functions/src/modules/trips/service.ts):
 *
 *  - `trips/{id}`: status SCHEDULED, isPublic true, no crew, seatsAvailable = layout seat count;
 *  - `trips/{id}/seats/{label}`: one AVAILABLE doc per SEAT cell of the bus layout (no PII);
 *  - `trips/{id}/tripEvents/{id}-published`: the DRAFT -> SCHEDULED STATUS_CHANGED event;
 *  - the bus `scheduleLocks` doc version is bumped once per trip (ADR 0019);
 *  - the layout is marked `inUse: true` (layouts are immutable once used).
 *
 * No crew is assigned (there are no sign-in accounts): `publishTrip` requires only a bus, so
 * `driverUid`/`conductorUid` are null and `crewUids` is []. `trips-startTrip` needs crew.
 *
 * Deterministic: ids and times derive from the route and `ctx.baseDate` (Africa/Lusaka date),
 * so a rerun with the same base date produces identical documents. The bus allocation is a
 * greedy pass that never overlaps `[departureAt, arrivalEta + 60 min turnaround]` (ADR 0019).
 */
import {
  Collections,
  Subcollections,
  lusakaDateKey,
  type Amenity,
  type BusDoc,
  type CityDoc,
  type FareRule,
  type OperatorDoc,
  type RouteDoc,
  type RouteStop,
  type ScheduleLockDoc,
  type SeatLayoutDoc,
  type StationDoc,
  type TripDoc,
  type TripEventDoc,
  type TripSeatDoc,
  type TripStop,
} from '@bus-it/shared';
import { SEED_ACTOR, all, get, put, putTop, ts, type SeedContext } from '../support.js';
import { ROUTE_SPECS, routeId } from './routes.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Same constant as functions/src/modules/trips/schedule.ts (ADR 0019). */
export const TURNAROUND_MINUTES = 60;
/** Africa/Lusaka is UTC+02:00 all year (no DST). */
export const LUSAKA_OFFSET = '+02:00';
export const TRIPS_PER_ROUTE = 3;
export const FIRST_DAY_OFFSET = 1;
export const DAYS_SPAN = 14;
/** Local departure times (HH:mm); every one lies within 05:00-22:00. */
export const DEPARTURE_TIMES: readonly string[] = [
  '05:30',
  '07:00',
  '08:30',
  '10:00',
  '12:30',
  '14:00',
  '16:30',
  '19:00',
  '21:30',
];
export const EARLIEST_LOCAL_MINUTE = 5 * 60;
export const LATEST_LOCAL_MINUTE = 22 * 60;

export const tripIdFor = (routeDocId: string, serviceDate: string, time: string): string =>
  `trip-${routeDocId.replace(/^rt-/, '')}-${serviceDate.replace(/-/g, '')}-${time.replace(':', '')}`;

/** Adds whole days to a YYYY-MM-DD calendar date. */
export function addDays(date: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid base date "${date}"`);
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid base date "${date}"`);
  }
  return new Date(ms + days * DAY_MS).toISOString().slice(0, 10);
}

export const lusakaLocalToMs = (date: string, time: string): number =>
  Date.parse(`${date}T${time}:00${LUSAKA_OFFSET}`);

/** Minutes since local midnight (Africa/Lusaka) of an instant. */
export function lusakaMinuteOfDay(ms: number): number {
  const d = new Date(ms + 2 * 60 * MINUTE_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export interface Window {
  startMs: number;
  /** arrival + turnaround */
  endMs: number;
}
export const windowOf = (departureMs: number, arrivalMs: number): Window => ({
  startMs: departureMs,
  endMs: arrivalMs + TURNAROUND_MINUTES * MINUTE_MS,
});
/** Mirrors `overlapsWindow` in schedule.ts: the new window is extended by the turnaround too. */
export function windowsOverlap(busy: Window, startMs: number, arrivalMs: number): boolean {
  const newEnd = arrivalMs + TURNAROUND_MINUTES * MINUTE_MS;
  return busy.startMs < newEnd && startMs < busy.endMs;
}

interface PlannedTrip {
  routeDoc: RouteDoc;
  operator: OperatorDoc;
  serviceDate: string;
  time: string;
  departureMs: number;
  arrivalMs: number;
  id: string;
}

function planTrips(ctx: SeedContext): PlannedTrip[] {
  const out: PlannedTrip[] = [];
  ROUTE_SPECS.forEach((spec, ri) => {
    const routeDoc = get<RouteDoc>(ctx, Collections.ROUTES, routeId(spec.op, spec.code));
    const operator = get<OperatorDoc>(ctx, Collections.OPERATORS, routeDoc.operatorId);
    for (let k = 0; k < TRIPS_PER_ROUTE; k++) {
      const dayOffset = FIRST_DAY_OFFSET + ((ri * 2 + k * 5) % DAYS_SPAN);
      const time = DEPARTURE_TIMES[(ri * 3 + k * 4) % DEPARTURE_TIMES.length] as string;
      const serviceDate = addDays(ctx.baseDate, dayOffset);
      const departureMs = lusakaLocalToMs(serviceDate, time);
      out.push({
        routeDoc,
        operator,
        serviceDate,
        time,
        departureMs,
        arrivalMs: departureMs + routeDoc.durationMinutes * MINUTE_MS,
        id: tripIdFor(routeDoc.id, serviceDate, time),
      });
    }
  });
  return out.sort((a, b) => a.departureMs - b.departureMs || a.id.localeCompare(b.id));
}

/** Same logic as `bookablePairs` / `lowestBookableFare` / `searchKeysFor` in the trips service. */
function bookablePairs(route: Pick<RouteDoc, 'stops'>): { from: RouteStop; to: RouteStop }[] {
  const pairs: { from: RouteStop; to: RouteStop }[] = [];
  for (const from of route.stops) {
    if (!from.allowBoarding) continue;
    for (const to of route.stops) {
      if (!to.allowAlighting || to.seq <= from.seq) continue;
      pairs.push({ from, to });
    }
  }
  return pairs;
}
export function lowestBookableFare(route: Pick<RouteDoc, 'stops'>, fares: FareRule[]): number {
  const amounts = bookablePairs(route)
    .map((p) => fares.find((f) => f.fromStopId === p.from.stopId && f.toStopId === p.to.stopId))
    .filter((f): f is FareRule => Boolean(f))
    .map((f) => f.amountMinor);
  if (amounts.length === 0) throw new Error('Route has no bookable fares');
  return Math.min(...amounts);
}
export function searchKeysFor(route: Pick<RouteDoc, 'stops'>, serviceDate: string): string[] {
  const keys = new Set<string>();
  for (const { from, to } of bookablePairs(route)) {
    keys.add(`${from.cityId}__${to.cityId}__${serviceDate}`);
  }
  return [...keys];
}

export function generateTrips(ctx: SeedContext): void {
  const now = ts(lusakaLocalToMs(ctx.baseDate, '00:00'));
  const planned = planTrips(ctx);

  // Active buses per operator, in a fixed order.
  const busesByOp = new Map<string, BusDoc[]>();
  for (const b of all<BusDoc>(ctx, Collections.BUSES)) {
    if (b.status !== 'ACTIVE') continue;
    const list = busesByOp.get(b.operatorId) ?? [];
    list.push(b);
    busesByOp.set(b.operatorId, list);
  }
  const busy = new Map<string, Window[]>();
  const cursor = new Map<string, number>();
  const tripCount = new Map<string, number>();

  for (const p of planned) {
    const buses = busesByOp.get(p.operator.id) ?? [];
    if (buses.length === 0) throw new Error(`No active bus for ${p.operator.id}`);
    let bus: BusDoc | null = null;
    const start = cursor.get(p.operator.id) ?? 0;
    for (let i = 0; i < buses.length && !bus; i++) {
      const cand = buses[(start + i) % buses.length] as BusDoc;
      const windows = busy.get(cand.id) ?? [];
      if (!windows.some((w) => windowsOverlap(w, p.departureMs, p.arrivalMs))) {
        bus = cand;
        cursor.set(p.operator.id, (start + i + 1) % buses.length);
      }
    }
    if (!bus) throw new Error(`No free bus for ${p.id}; widen the schedule`);
    busy.set(bus.id, [...(busy.get(bus.id) ?? []), windowOf(p.departureMs, p.arrivalMs)]);
    tripCount.set(bus.id, (tripCount.get(bus.id) ?? 0) + 1);

    const layout = get<SeatLayoutDoc>(ctx, Collections.SEAT_LAYOUTS, bus.seatLayoutId);
    const route = p.routeDoc;
    const fares: FareRule[] = route.fares.map((f) => ({ ...f }));
    const stops: TripStop[] = route.stops.map((s) => ({
      ...s,
      stationName: get<StationDoc>(ctx, Collections.STATIONS, s.stationId).name,
      cityName: get<CityDoc>(ctx, Collections.CITIES, s.cityId).name,
      scheduledArrivalAt: ts(p.departureMs + s.arrivalOffsetMinutes * MINUTE_MS),
      scheduledDepartureAt: ts(p.departureMs + s.departureOffsetMinutes * MINUTE_MS),
    }));
    const serviceDate = lusakaDateKey(new Date(p.departureMs));

    const trip: TripDoc = {
      id: p.id,
      operatorId: p.operator.id,
      operatorName: p.operator.name,
      operatorLogoPath: p.operator.logoPath,
      routeId: route.id,
      routeCode: route.code,
      originCityId: route.originCityId,
      destinationCityId: route.destinationCityId,
      busId: bus.id,
      busRegistration: bus.registrationNumber,
      busType: bus.busType,
      amenities: [...bus.amenities] as Amenity[],
      seatLayoutId: layout.id,
      seatCapacity: layout.seatCount,
      departureAt: ts(p.departureMs),
      arrivalEta: ts(p.arrivalMs),
      serviceDate,
      stops,
      fares,
      fromFareMinor: lowestBookableFare(route, fares),
      currency: route.currency,
      driverUid: null,
      conductorUid: null,
      crewUids: [],
      status: 'SCHEDULED',
      isPublic: true,
      bookingOpensAt: now,
      bookingClosesAt: ts(
        p.departureMs - p.operator.settings.onlineBookingCloseMinutes * MINUTE_MS,
      ),
      seatsAvailable: layout.seatCount,
      seatsBooked: 0,
      searchKeys: searchKeysFor(route, serviceDate),
      offlineScanner: null,
      delayMinutes: 0,
      departedAt: null,
      arrivedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelReason: null,
      schemaVersion: 1,
      createdAt: now,
      createdBy: SEED_ACTOR,
      updatedAt: now,
      updatedBy: SEED_ACTOR,
    };
    putTop(ctx, Collections.TRIPS, trip.id, trip);

    // Seat materialisation (generateTripSeats in fleet/layout.ts): one doc per SEAT cell.
    for (const c of layout.cells) {
      if (c.type !== 'SEAT' || !c.seatLabel) continue;
      const seat: TripSeatDoc = {
        tripId: trip.id,
        operatorId: trip.operatorId,
        seatLabel: c.seatLabel,
        row: c.row,
        col: c.col,
        deck: c.deck,
        status: 'AVAILABLE',
        holdId: null,
        holdExpiresAt: null,
        bookingId: null,
        ticketId: null,
        blockedReason: null,
        version: 0,
        updatedAt: now,
      };
      put(
        ctx,
        `${Collections.TRIPS}/${Subcollections.TRIP_SEATS}`,
        `${Collections.TRIPS}/${trip.id}/${Subcollections.TRIP_SEATS}/${c.seatLabel}`,
        seat,
      );
    }

    const event: TripEventDoc = {
      tripId: trip.id,
      operatorId: trip.operatorId,
      type: 'STATUS_CHANGED',
      fromStatus: 'DRAFT',
      toStatus: 'SCHEDULED',
      actorUid: SEED_ACTOR,
      deviceId: null,
      notes: 'Published by seed',
      data: {},
      at: now,
    };
    put(
      ctx,
      `${Collections.TRIPS}/${Subcollections.TRIP_EVENTS}`,
      `${Collections.TRIPS}/${trip.id}/${Subcollections.TRIP_EVENTS}/${trip.id}-published`,
      event,
    );

    // publishTrip: layouts become immutable once used.
    layout.inUse = true;
  }

  // writeScheduleLocks: version+1 per trip assignment of the bus.
  for (const [busId, n] of tripCount) {
    const lock = get<ScheduleLockDoc>(ctx, Collections.SCHEDULE_LOCKS, `BUS__${busId}`);
    lock.version = n;
    lock.updatedAt = now;
  }
}
