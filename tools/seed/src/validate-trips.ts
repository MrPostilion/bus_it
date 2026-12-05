/** Integrity checks for trips, seats, events, bus schedules and locks (see generators/trips.ts). */
import {
  Collections,
  Subcollections,
  lusakaDateKey,
  type BusDoc,
  type OperatorDoc,
  type RouteDoc,
  type ScheduleLockDoc,
  type SeatLayoutDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import {
  EARLIEST_LOCAL_MINUTE,
  LATEST_LOCAL_MINUTE,
  lowestBookableFare,
  lusakaMinuteOfDay,
  searchKeysFor,
  windowOf,
  windowsOverlap,
} from './generators/trips.js';
import type { SeedContext } from './support.js';

/** Person-related collections that live mode must never contain (Auth users are separate). */
export const PERSON_KINDS: readonly string[] = [
  Collections.USERS,
  Collections.OPERATOR_EMPLOYEES,
  'pushTokens',
];

/** Pairs of trip ids that use the same bus at overlapping times (incl. turnaround). Pure. */
export function findBusOverlaps(
  trips: ReadonlyArray<Pick<TripDoc, 'id' | 'busId' | 'departureAt' | 'arrivalEta'>>,
): Array<[string, string]> {
  const byBus = new Map<string, typeof trips>();
  for (const t of trips) {
    if (!t.busId) continue;
    byBus.set(t.busId, [...(byBus.get(t.busId) ?? []), t]);
  }
  const clashes: Array<[string, string]> = [];
  for (const list of byBus.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const w = windowOf(a.departureAt.toMillis(), a.arrivalEta.toMillis());
        if (windowsOverlap(w, b.departureAt.toMillis(), b.arrivalEta.toMillis())) {
          clashes.push([a.id, b.id]);
        }
      }
    }
  }
  return clashes;
}

export function validateTripIntegrity(ctx: SeedContext, err: (m: string) => void): void {
  const docs = [...ctx.docs.values()];
  const kind = (k: string): typeof docs => docs.filter((d) => d.kind === k);
  const data = <T>(k: string, id: string): T | undefined =>
    ctx.docs.get(`${k}/${id}`)?.data as T | undefined;

  if (ctx.live) {
    if (ctx.authUsers.length > 0) err('live plan must not contain Auth users');
    for (const d of docs) {
      if (PERSON_KINDS.includes(d.kind)) err(`${d.path}: person data is forbidden in live mode`);
    }
  }

  const seatKind = `${Collections.TRIPS}/${Subcollections.TRIP_SEATS}`;
  const seatsByTrip = new Map<string, TripSeatDoc[]>();
  for (const d of kind(seatKind)) {
    const s = d.data as unknown as TripSeatDoc;
    seatsByTrip.set(s.tripId, [...(seatsByTrip.get(s.tripId) ?? []), s]);
    if (d.path !== `${Collections.TRIPS}/${s.tripId}/${Subcollections.TRIP_SEATS}/${s.seatLabel}`)
      err(`${d.path}: path does not match tripId/seatLabel`);
  }

  const trips = kind(Collections.TRIPS).map((d) => d.data as unknown as TripDoc);
  const lockCount = new Map<string, number>();
  for (const t of trips) {
    const at = `${Collections.TRIPS}/${t.id}`;
    const route = data<RouteDoc>(Collections.ROUTES, t.routeId);
    const bus = t.busId ? data<BusDoc>(Collections.BUSES, t.busId) : undefined;
    const op = data<OperatorDoc>(Collections.OPERATORS, t.operatorId);
    if (!route || !bus || !op) {
      err(`${at}: unknown route, bus or operator`);
      continue;
    }
    if (route.operatorId !== t.operatorId || bus.operatorId !== t.operatorId)
      err(`${at}: route/bus belong to another operator (tenant leak)`);
    if (bus.status !== 'ACTIVE') err(`${at}: bus ${bus.id} is not ACTIVE`);
    const layout = data<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, bus.seatLayoutId);
    if (!layout) {
      err(`${at}: unknown layout`);
      continue;
    }
    if (t.seatLayoutId !== layout.id || t.seatCapacity !== layout.seatCount)
      err(`${at}: seatLayoutId/seatCapacity do not match the bus layout`);
    if (!layout.inUse) err(`${at}: layout ${layout.id} must be inUse after publish`);
    if (t.status !== 'SCHEDULED' || !t.isPublic) err(`${at}: must be SCHEDULED and public`);
    if (t.seatsAvailable !== layout.seatCount || t.seatsBooked !== 0)
      err(`${at}: seat counters do not match the layout`);
    if (t.busRegistration !== bus.registrationNumber || t.busType !== bus.busType)
      err(`${at}: bus snapshot mismatch`);
    if (JSON.stringify(t.fares) !== JSON.stringify(route.fares))
      err(`${at}: fares differ from the route snapshot`);
    if (t.fromFareMinor !== lowestBookableFare(route, t.fares)) err(`${at}: fromFareMinor wrong`);
    if (t.stops.length !== route.stops.length) err(`${at}: stops do not match the route`);
    if (t.arrivalEta.toMillis() - t.departureAt.toMillis() !== route.durationMinutes * 60_000)
      err(`${at}: arrivalEta != departure + route duration`);
    if (t.serviceDate !== lusakaDateKey(new Date(t.departureAt.toMillis())))
      err(`${at}: serviceDate is not the Lusaka date of departure`);
    const minute = lusakaMinuteOfDay(t.departureAt.toMillis());
    if (minute < EARLIEST_LOCAL_MINUTE || minute > LATEST_LOCAL_MINUTE)
      err(`${at}: local departure outside 05:00-22:00`);
    if (
      JSON.stringify([...t.searchKeys].sort()) !==
      JSON.stringify(searchKeysFor(route, t.serviceDate).sort())
    )
      err(`${at}: searchKeys wrong`);
    if (t.bookingClosesAt.toMillis() > t.departureAt.toMillis())
      err(`${at}: booking closes after departure`);
    if (
      JSON.stringify(t.crewUids) !== JSON.stringify([t.driverUid, t.conductorUid].filter(Boolean))
    )
      err(`${at}: crewUids inconsistent`);
    if (ctx.live && (t.driverUid || t.conductorUid || t.crewUids.length > 0))
      err(`${at}: crew is forbidden in live mode`);

    const seats = seatsByTrip.get(t.id) ?? [];
    const labels = seats.map((s) => s.seatLabel).sort();
    if (
      seats.length !== layout.seatCount ||
      JSON.stringify(labels) !== JSON.stringify([...layout.seatLabels].sort())
    )
      err(`${at}: seat docs do not match the layout seat labels`);
    for (const s of seats) {
      if (s.status !== 'AVAILABLE' || s.operatorId !== t.operatorId)
        err(`${at}/seats/${s.seatLabel}: must be AVAILABLE and tenant-owned`);
    }
    if (!ctx.docs.has(`${at}/${Subcollections.TRIP_EVENTS}/${t.id}-published`))
      err(`${at}: publish event missing`);
    lockCount.set(bus.id, (lockCount.get(bus.id) ?? 0) + 1);
  }

  for (const [a, b] of findBusOverlaps(trips)) err(`bus overlap between trips ${a} and ${b}`);

  if (trips.length > 0) {
    for (const [busId, n] of lockCount) {
      const lock = data<ScheduleLockDoc>(Collections.SCHEDULE_LOCKS, `BUS__${busId}`);
      if (!lock || lock.version !== n) err(`scheduleLocks/BUS__${busId}: version != trips (${n})`);
    }
  }
}
