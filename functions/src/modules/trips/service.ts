/**
 * Trips module service: scheduling, resource assignment, publishing (seat materialisation),
 * cancellation and public search.
 *
 * Rules enforced here: tenant from AuthContext only (platform staff pass targetOperatorId,
 * audited cross-tenant); status changes via `assertTransition`; bus/crew assignment serialised
 * through `scheduleLocks` (docs/adr/0019); seats materialised from the bus's immutable layout
 * (docs/adr/0003); money in integer ngwee; instants from the injected Clock.
 */
import type {
  advanceTripStatusInput,
  assignTripResourcesInput,
  bulkCreateTripsInput,
  cancelTripInput,
  publishTripInput,
  reportDelayInput,
  tripActionInput,
  updateTripInput,
} from '@bus-it/shared';
import {
  AppErrorCode,
  assertTransition,
  BOOKABLE_TRIP_STATUSES,
  BusStatus,
  Collections,
  DISPLAY_TIMEZONE,
  lusakaDateKey,
  OperatorStatus,
  OutboxEventType,
  Permission,
  RecordStatus,
  Role,
  SalesChannel,
  SeatStatus,
  TRIP_TRANSITIONS,
  TripEventType,
  TripStatus,
  UserStatus,
  type Amenity,
  type BusDoc,
  type CityDoc,
  type CreateTripInput,
  type FareRule,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type RouteDoc,
  type RouteStop,
  type SearchTripsInput,
  type SeatLayoutDoc,
  type StationDoc,
  type TripDoc,
  type TripEventDoc,
  type TripSeatDoc,
  type TripStop,
} from '@bus-it/shared';
import type { z } from 'zod';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { writeOutbox } from '../../lib/outbox.js';
import { scheduleLockId, tripEventsPath, tripSeatsPath } from '../../lib/paths.js';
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
import { instant, type Instant, type Tx } from '../../lib/store.js';
import { generateTripSeats } from '../fleet/layout.js';
import {
  assertNoScheduleOverlap,
  busResource,
  collectBusyWindows,
  crewResource,
  findConflict,
  readScheduleLocks,
  writeScheduleLocks,
  type BusyWindow,
  type LockSnapshot,
  type ScheduleResource,
} from './schedule.js';

const MINUTE_MS = 60_000;
const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Parsed callable inputs (defaults applied) for the schemas without an exported type alias. */
type BulkCreateTripsInput = z.infer<typeof bulkCreateTripsInput>;
type UpdateTripInput = z.infer<typeof updateTripInput>;
type AssignTripResourcesInput = z.infer<typeof assignTripResourcesInput>;
type PublishTripInput = z.infer<typeof publishTripInput>;
type CancelTripInput = z.infer<typeof cancelTripInput>;

// ---------------------------------------------------------------- pure helpers

/** Parses an ISO instant from the wire; VALIDATION_FAILED when unparseable. */
export function parseInstant(iso: string): Date {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Invalid date/time', undefined, {
      value: ['Invalid ISO-8601 instant'],
    });
  }
  return new Date(ms);
}

export const toIso = (i: { toMillis(): number }): string => new Date(i.toMillis()).toISOString();

/**
 * Africa/Lusaka local wall-clock (YYYY-MM-DD + HH:mm) to a UTC instant. Lusaka is CAT
 * (UTC+02:00) all year with no DST, so the offset is fixed (see shared/time.ts).
 */
export function lusakaLocalToInstant(date: string, time: string): Date {
  const ms = Date.parse(`${date}T${time}:00+02:00`);
  if (!Number.isFinite(ms)) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Invalid local departure time', undefined, {
      departureLocalTime: ['Invalid HH:mm'],
    });
  }
  return new Date(ms);
}

/** Africa/Lusaka local HH:mm of an instant (used for search time filters). */
export function lusakaLocalTimeOf(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('hour')}:${get('minute')}`;
}

/** Fare for a stop pair from the trip's snapshot; FARE_NOT_CONFIGURED when absent. */
export function fareFor(
  trip: Pick<TripDoc, 'fares'>,
  fromStopId: string,
  toStopId: string,
): number {
  const fare = trip.fares.find((f) => f.fromStopId === fromStopId && f.toStopId === toStopId);
  if (!fare) {
    throw new AppError(AppErrorCode.FARE_NOT_CONFIGURED, 'No fare is configured for this journey', {
      fromStopId,
      toStopId,
    });
  }
  return fare.amountMinor;
}

/** Boarding/alighting stops must exist, allow the movement and be in travel order. */
export function assertJourney(
  trip: Pick<TripDoc, 'stops'>,
  boardingStopId: string,
  alightingStopId: string,
): { from: TripStop; to: TripStop } {
  const from = trip.stops.find((s) => s.stopId === boardingStopId);
  const to = trip.stops.find((s) => s.stopId === alightingStopId);
  if (!from || !to || !from.allowBoarding || !to.allowAlighting || from.seq >= to.seq) {
    throw new AppError(
      AppErrorCode.VALIDATION_FAILED,
      'Invalid boarding/alighting stops for this trip',
      { boardingStopId, alightingStopId },
    );
  }
  return { from, to };
}

export interface BookableOptions {
  channel: SalesChannel;
  /** Counter sales may continue until this many minutes before departure. */
  counterCloseMinutes?: number;
}

/** Trip status + booking window gate shared by holds and bookings. */
export function assertBookable(trip: TripDoc, now: Instant, opts: BookableOptions): void {
  if (!BOOKABLE_TRIP_STATUSES.includes(trip.status)) {
    throw new AppError(AppErrorCode.TRIP_NOT_BOOKABLE, 'Trip is not open for booking', {
      status: trip.status,
    });
  }
  const nowMs = now.toMillis();
  if (nowMs < trip.bookingOpensAt.toMillis()) {
    throw new AppError(AppErrorCode.BOOKING_WINDOW_CLOSED, 'Booking has not opened yet');
  }
  const closeMs =
    opts.channel === SalesChannel.COUNTER && opts.counterCloseMinutes !== undefined
      ? trip.departureAt.toMillis() - opts.counterCloseMinutes * MINUTE_MS
      : trip.bookingClosesAt.toMillis();
  if (nowMs > closeMs) {
    throw new AppError(AppErrorCode.BOOKING_WINDOW_CLOSED, 'Booking has closed for this trip');
  }
}

/** Stop pairs a passenger may buy: boarding allowed at `from`, alighting at `to`, in order. */
export function bookablePairs(
  route: Pick<RouteDoc, 'stops'>,
): { from: RouteStop; to: RouteStop }[] {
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

/** Applies per-trip fare overrides onto the route snapshot; unknown pairs are rejected. */
export function applyFareOverrides(
  route: Pick<RouteDoc, 'stops' | 'fares'>,
  overrides: readonly { fromStopId: string; toStopId: string; amountMinor: number }[] | undefined,
): FareRule[] {
  const fares = route.fares.map((f) => ({ ...f }));
  for (const o of overrides ?? []) {
    const target = fares.find((f) => f.fromStopId === o.fromStopId && f.toStopId === o.toStopId);
    if (!target) {
      throw new AppError(
        AppErrorCode.FARE_NOT_CONFIGURED,
        'Fare override does not match a route fare',
        { fromStopId: o.fromStopId, toStopId: o.toStopId },
      );
    }
    target.amountMinor = o.amountMinor;
  }
  return fares;
}

/** Lowest fare across bookable pairs; FARE_NOT_CONFIGURED when the route sells nothing. */
export function lowestBookableFare(
  route: Pick<RouteDoc, 'stops'>,
  fares: readonly FareRule[],
): number {
  const amounts = bookablePairs(route)
    .map((p) => fares.find((f) => f.fromStopId === p.from.stopId && f.toStopId === p.to.stopId))
    .filter((f): f is FareRule => Boolean(f))
    .map((f) => f.amountMinor);
  if (amounts.length === 0) {
    throw new AppError(AppErrorCode.FARE_NOT_CONFIGURED, 'Route has no bookable fares');
  }
  return Math.min(...amounts);
}

/** `${fromCityId}__${toCityId}__${serviceDate}` for every bookable pair (deduped). */
export function searchKeysFor(route: Pick<RouteDoc, 'stops'>, serviceDate: string): string[] {
  const keys = new Set<string>();
  for (const { from, to } of bookablePairs(route)) {
    keys.add(`${from.cityId}__${to.cityId}__${serviceDate}`);
  }
  return [...keys];
}

/** Replaces the date segment of an existing search key (reschedule). */
export function rekeySearchKeys(keys: readonly string[], serviceDate: string): string[] {
  return keys.map((k) => {
    const i = k.lastIndexOf('__');
    return i < 0 ? k : `${k.slice(0, i)}__${serviceDate}`;
  });
}

export interface StopNames {
  stationName: Map<string, string>;
  cityName: Map<string, string>;
}

/** Snapshot of route stops with station/city names and scheduled times. */
export function buildTripStops(
  route: Pick<RouteDoc, 'stops'>,
  departureMs: number,
  names: StopNames,
): TripStop[] {
  return route.stops.map((s) => ({
    ...s,
    stationName: names.stationName.get(s.stationId) ?? s.stationId,
    cityName: names.cityName.get(s.cityId) ?? s.cityId,
    scheduledArrivalAt: instant(new Date(departureMs + s.arrivalOffsetMinutes * MINUTE_MS)),
    scheduledDepartureAt: instant(new Date(departureMs + s.departureOffsetMinutes * MINUTE_MS)),
  }));
}

// ---------------------------------------------------------------- loaders

async function loadActiveRoute(tx: Tx, operatorId: string, routeId: string): Promise<RouteDoc> {
  const route = await getTenantDoc<RouteDoc>(tx, Collections.ROUTES, routeId, operatorId, 'Route');
  if (route.status !== RecordStatus.ACTIVE) throw notFound('Route');
  return route;
}

async function loadActiveBus(tx: Tx, operatorId: string, busId: string): Promise<BusDoc> {
  const bus = await getTenantDoc<BusDoc>(tx, Collections.BUSES, busId, operatorId, 'Bus');
  if (bus.status !== BusStatus.ACTIVE) {
    throw new AppError(AppErrorCode.RESOURCE_IN_USE, 'Bus is not available for scheduling', {
      busId,
      status: bus.status,
    });
  }
  return bus;
}

async function loadLayout(tx: Tx, operatorId: string, layoutId: string): Promise<SeatLayoutDoc> {
  const layout = await getTenantDoc<SeatLayoutDoc>(
    tx,
    Collections.SEAT_LAYOUTS,
    layoutId,
    operatorId,
    'Seat layout',
  );
  if (layout.status !== RecordStatus.ACTIVE) throw notFound('Seat layout');
  return layout;
}

/** Crew must be an ACTIVE employee of the same operator with the matching role. */
async function assertCrew(
  tx: Tx,
  operatorId: string,
  uid: string | null | undefined,
  role: Role,
): Promise<void> {
  if (!uid) return;
  const emp = await tx.get<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, uid);
  if (
    !emp ||
    emp.operatorId !== operatorId ||
    emp.role !== role ||
    emp.status !== UserStatus.ACTIVE
  ) {
    throw notFound('Crew member');
  }
}

async function loadStopNames(tx: Tx, route: Pick<RouteDoc, 'stops'>): Promise<StopNames> {
  const stationName = new Map<string, string>();
  const cityName = new Map<string, string>();
  for (const stop of route.stops) {
    if (!stationName.has(stop.stationId)) {
      const station = await tx.get<StationDoc>(Collections.STATIONS, stop.stationId);
      stationName.set(stop.stationId, station?.name ?? stop.stationId);
    }
    if (!cityName.has(stop.cityId)) {
      const city = await tx.get<CityDoc>(Collections.CITIES, stop.cityId);
      cityName.set(stop.cityId, city?.name ?? stop.cityId);
    }
  }
  return { stationName, cityName };
}

// ---------------------------------------------------------------- seat materialisation

/** Existing seat labels of a trip (read before any write). */
export async function readSeatLabels(tx: Tx, tripId: string): Promise<Set<string>> {
  const seats = await tx.query<TripSeatDoc>(tripSeatsPath(tripId), []);
  return new Set(seats.map((s) => s.seatLabel));
}

/**
 * Creates the missing `trips/{tripId}/seats/{seatLabel}` docs from the layout. Idempotent:
 * labels that already exist are skipped, so re-publishing never duplicates seats.
 */
export function writeSeats(
  tx: Tx,
  trip: Pick<TripDoc, 'id' | 'operatorId'>,
  layout: Pick<SeatLayoutDoc, 'cells'>,
  now: Instant,
  existing: ReadonlySet<string>,
): number {
  const path = tripSeatsPath(trip.id);
  let created = 0;
  for (const seat of generateTripSeats(layout, trip.id, trip.operatorId, now)) {
    if (existing.has(seat.seatLabel)) continue;
    tx.create(path, seat.seatLabel, asDoc(seat));
    created += 1;
  }
  return created;
}

function writeTripEvent(
  tx: Tx,
  id: string,
  now: Instant,
  ctx: ServiceCtx,
  trip: Pick<TripDoc, 'id' | 'operatorId'>,
  type: TripEventType,
  fromStatus: TripStatus | null,
  toStatus: TripStatus | null,
  notes: string | null,
): void {
  const event: TripEventDoc = {
    tripId: trip.id,
    operatorId: trip.operatorId,
    type,
    fromStatus,
    toStatus,
    actorUid: ctx.actor.uid,
    deviceId: null,
    notes,
    data: {},
    at: now,
  };
  tx.create(tripEventsPath(trip.id), id, asDoc(event));
}

const resourcesFor = (
  busId: string | null | undefined,
  driverUid: string | null | undefined,
  conductorUid: string | null | undefined,
): ScheduleResource[] => [
  ...(busId ? [busResource(busId)] : []),
  ...(driverUid ? [crewResource(driverUid)] : []),
  ...(conductorUid ? [crewResource(conductorUid)] : []),
];

// ---------------------------------------------------------------- trips-createTrip

export async function createTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateTripInput,
): Promise<{ id: string; status: TripStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const id = deps.newId();

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const operator = await loadOperator(tx, scope.operatorId);
      assertOperatorActive(operator);
      const route = await loadActiveRoute(tx, scope.operatorId, input.routeId);
      const bus = input.busId ? await loadActiveBus(tx, scope.operatorId, input.busId) : null;
      const layout = bus ? await loadLayout(tx, scope.operatorId, bus.seatLayoutId) : null;
      await assertCrew(tx, scope.operatorId, input.driverUid, Role.DRIVER);
      await assertCrew(tx, scope.operatorId, input.conductorUid, Role.CONDUCTOR);
      if (input.publish && !bus) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'A bus must be assigned before a trip can be published',
          undefined,
          { busId: ['Required when publish is true'] },
        );
      }

      const departure = parseInstant(input.departureAt);
      const arrival = new Date(departure.getTime() + route.durationMinutes * MINUTE_MS);
      const fares = applyFareOverrides(route, input.fareOverrides);
      const fromFareMinor = lowestBookableFare(route, fares);
      const serviceDate = lusakaDateKey(departure);
      const bookingOpensAt = input.bookingOpensAt
        ? instant(parseInstant(input.bookingOpensAt))
        : now;
      const bookingClosesAt = input.bookingClosesAt
        ? instant(parseInstant(input.bookingClosesAt))
        : instant(
            new Date(departure.getTime() - operator.settings.onlineBookingCloseMinutes * MINUTE_MS),
          );
      if (bookingClosesAt.toMillis() > departure.getTime()) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'Booking must close at or before departure',
          undefined,
          { bookingClosesAt: ['Must not be after departureAt'] },
        );
      }

      const resources = resourcesFor(input.busId, input.driverUid, input.conductorUid);
      const locks = await readScheduleLocks(tx, resources);
      await assertNoScheduleOverlap(tx, {
        resources,
        startMs: departure.getTime(),
        endMs: arrival.getTime(),
      });
      const names = await loadStopNames(tx, route);

      const status = input.publish ? TripStatus.SCHEDULED : TripStatus.DRAFT;
      const doc: TripDoc = {
        id,
        operatorId: scope.operatorId,
        operatorName: operator.name,
        operatorLogoPath: operator.logoPath,
        routeId: route.id,
        routeCode: route.code,
        originCityId: route.originCityId,
        destinationCityId: route.destinationCityId,
        busId: bus?.id ?? null,
        busRegistration: bus?.registrationNumber ?? null,
        busType: bus?.busType ?? null,
        amenities: (bus?.amenities ?? []) as Amenity[],
        seatLayoutId: layout?.id ?? '',
        seatCapacity: layout?.seatCount ?? 0,
        departureAt: instant(departure),
        arrivalEta: instant(arrival),
        serviceDate,
        stops: buildTripStops(route, departure.getTime(), names),
        fares,
        fromFareMinor,
        currency: route.currency,
        driverUid: input.driverUid,
        conductorUid: input.conductorUid,
        crewUids: [input.driverUid, input.conductorUid].filter((u): u is string => Boolean(u)),
        status,
        isPublic: input.publish,
        bookingOpensAt,
        bookingClosesAt,
        seatsAvailable: input.publish && layout ? layout.seatCount : 0,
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
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };

      writeScheduleLocks(tx, now, scope.operatorId, resources, locks);
      tx.create(Collections.TRIPS, id, asDoc(doc));
      if (input.publish && layout) {
        writeSeats(tx, doc, layout, now, new Set<string>());
        if (!layout.inUse) {
          tx.update(Collections.SEAT_LAYOUTS, layout.id, {
            inUse: true,
            updatedAt: now,
            updatedBy: actor.uid,
          });
        }
        writeTripEvent(
          tx,
          deps.newId(),
          now,
          ctx,
          doc,
          TripEventType.STATUS_CHANGED,
          TripStatus.DRAFT,
          TripStatus.SCHEDULED,
          'Published on creation',
        );
      }
      audit(tx, ctx, {
        action: 'trips.createTrip',
        resourceType: 'trip',
        resourceId: id,
        operatorId: scope.operatorId,
        crossTenant: scope.crossTenant,
        after: {
          routeId: route.id,
          busId: doc.busId,
          departureAt: doc.departureAt.toMillis(),
          status,
        },
      });
      return { id, status };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'trips-createTrip',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- trips-bulkCreateTrips

export interface BulkCreateResult {
  created: string[];
  conflicts: { date: string; appCode: string }[];
}

export async function bulkCreateTrips(
  deps: Deps,
  ctx: ServiceCtx,
  input: BulkCreateTripsInput,
): Promise<BulkCreateResult> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const operator = await loadOperator(tx, scope.operatorId);
      assertOperatorActive(operator);
      const route = await loadActiveRoute(tx, scope.operatorId, input.routeId);
      const bus = input.busId ? await loadActiveBus(tx, scope.operatorId, input.busId) : null;
      const layout = bus ? await loadLayout(tx, scope.operatorId, bus.seatLayoutId) : null;
      await assertCrew(tx, scope.operatorId, input.driverUid, Role.DRIVER);
      await assertCrew(tx, scope.operatorId, input.conductorUid, Role.CONDUCTOR);
      if (input.publish && !bus) {
        throw new AppError(
          AppErrorCode.VALIDATION_FAILED,
          'A bus must be assigned before trips can be published',
          undefined,
          { busId: ['Required when publish is true'] },
        );
      }

      const fares = applyFareOverrides(route, undefined);
      const fromFareMinor = lowestBookableFare(route, fares);
      const resources = resourcesFor(input.busId, input.driverUid, input.conductorUid);
      const locks = await readScheduleLocks(tx, resources);

      const planned = input.dates.map((date) => {
        const departure = lusakaLocalToInstant(date, input.departureLocalTime);
        return {
          date,
          departure,
          arrival: new Date(departure.getTime() + route.durationMinutes * MINUTE_MS),
        };
      });
      const first = planned[0];
      const last = planned[planned.length - 1];
      const busy: Map<string, BusyWindow[]> =
        first && last
          ? await collectBusyWindows(tx, {
              resources,
              fromMs: first.departure.getTime(),
              toMs: last.arrival.getTime(),
            })
          : new Map();
      const names = await loadStopNames(tx, route);

      // Phase 1: decide per date without writing anything.
      const accepted: { date: string; departure: Date; arrival: Date; id: string }[] = [];
      const conflicts: { date: string; appCode: string }[] = [];
      for (const p of planned) {
        let conflictCode: string | null = null;
        for (const r of resources) {
          const windows = busy.get(scheduleLockId(r.type, r.id)) ?? [];
          if (findConflict(windows, p.departure.getTime(), p.arrival.getTime())) {
            conflictCode =
              r.type === 'BUS'
                ? AppErrorCode.BUS_SCHEDULE_CONFLICT
                : AppErrorCode.CREW_SCHEDULE_CONFLICT;
            break;
          }
        }
        if (conflictCode) {
          conflicts.push({ date: p.date, appCode: conflictCode });
          continue;
        }
        const tripId = deps.newId();
        accepted.push({ ...p, id: tripId });
        // Later dates in the same batch must not overlap earlier ones.
        const window: BusyWindow = {
          tripId,
          startMs: p.departure.getTime(),
          endMs: p.arrival.getTime() + 60 * MINUTE_MS,
        };
        for (const r of resources) {
          const key = scheduleLockId(r.type, r.id);
          busy.set(key, [...(busy.get(key) ?? []), window]);
        }
      }

      // Phase 2: writes.
      writeScheduleLocks(tx, now, scope.operatorId, resources, locks);
      for (const a of accepted) {
        const serviceDate = lusakaDateKey(a.departure);
        const doc: TripDoc = {
          id: a.id,
          operatorId: scope.operatorId,
          operatorName: operator.name,
          operatorLogoPath: operator.logoPath,
          routeId: route.id,
          routeCode: route.code,
          originCityId: route.originCityId,
          destinationCityId: route.destinationCityId,
          busId: bus?.id ?? null,
          busRegistration: bus?.registrationNumber ?? null,
          busType: bus?.busType ?? null,
          amenities: (bus?.amenities ?? []) as Amenity[],
          seatLayoutId: layout?.id ?? '',
          seatCapacity: layout?.seatCount ?? 0,
          departureAt: instant(a.departure),
          arrivalEta: instant(a.arrival),
          serviceDate,
          stops: buildTripStops(route, a.departure.getTime(), names),
          fares,
          fromFareMinor,
          currency: route.currency,
          driverUid: input.driverUid,
          conductorUid: input.conductorUid,
          crewUids: [input.driverUid, input.conductorUid].filter((u): u is string => Boolean(u)),
          status: input.publish ? TripStatus.SCHEDULED : TripStatus.DRAFT,
          isPublic: input.publish,
          bookingOpensAt: now,
          bookingClosesAt: instant(
            new Date(
              a.departure.getTime() - operator.settings.onlineBookingCloseMinutes * MINUTE_MS,
            ),
          ),
          seatsAvailable: input.publish && layout ? layout.seatCount : 0,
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
          createdBy: actor.uid,
          updatedAt: now,
          updatedBy: actor.uid,
        };
        tx.create(Collections.TRIPS, a.id, asDoc(doc));
        if (input.publish && layout) {
          writeSeats(tx, doc, layout, now, new Set<string>());
        }
      }
      if (input.publish && layout && !layout.inUse && accepted.length > 0) {
        tx.update(Collections.SEAT_LAYOUTS, layout.id, {
          inUse: true,
          updatedAt: now,
          updatedBy: actor.uid,
        });
      }
      audit(tx, ctx, {
        action: 'trips.bulkCreateTrips',
        resourceType: 'trip',
        resourceId: accepted[0]?.id ?? route.id,
        operatorId: scope.operatorId,
        crossTenant: scope.crossTenant,
        after: {
          routeId: route.id,
          created: accepted.map((a) => a.id),
          conflicts: conflicts.map((c) => c.date),
        },
      });
      return { created: accepted.map((a) => a.id), conflicts };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'trips-bulkCreateTrips',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- trips-updateTrip

export async function updateTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateTripInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    if (trip.status !== TripStatus.DRAFT && trip.status !== TripStatus.SCHEDULED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'Only draft or scheduled trips can be edited',
        { status: trip.status },
      );
    }

    const departure = input.departureAt ? parseInstant(input.departureAt) : null;
    const durationMs = trip.arrivalEta.toMillis() - trip.departureAt.toMillis();
    const newDepartureMs = departure ? departure.getTime() : trip.departureAt.toMillis();
    const newArrivalMs = newDepartureMs + durationMs;
    const rescheduled = departure !== null && newDepartureMs !== trip.departureAt.toMillis();

    const resources = resourcesFor(trip.busId, trip.driverUid, trip.conductorUid);
    const locks: LockSnapshot = rescheduled ? await readScheduleLocks(tx, resources) : new Map();
    if (rescheduled) {
      await assertNoScheduleOverlap(tx, {
        resources,
        startMs: newDepartureMs,
        endMs: newArrivalMs,
        excludeTripId: trip.id,
      });
    }

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const set = (field: string, value: unknown, current: unknown): void => {
      if (value === undefined || JSON.stringify(current) === JSON.stringify(value)) return;
      before[field] = current;
      patch[field] = value;
    };

    if (rescheduled) {
      const serviceDate = lusakaDateKey(new Date(newDepartureMs));
      set('departureAt', instant(new Date(newDepartureMs)), trip.departureAt.toMillis());
      set('arrivalEta', instant(new Date(newArrivalMs)), trip.arrivalEta.toMillis());
      set('serviceDate', serviceDate, trip.serviceDate);
      set('searchKeys', rekeySearchKeys(trip.searchKeys, serviceDate), trip.searchKeys);
    }
    if (input.bookingOpensAt !== undefined) {
      set(
        'bookingOpensAt',
        instant(parseInstant(input.bookingOpensAt)),
        trip.bookingOpensAt.toMillis(),
      );
    }
    if (input.bookingClosesAt !== undefined) {
      set(
        'bookingClosesAt',
        instant(parseInstant(input.bookingClosesAt)),
        trip.bookingClosesAt.toMillis(),
      );
    }
    if (input.delayMinutes !== undefined) {
      set('delayMinutes', input.delayMinutes, trip.delayMinutes);
    }
    if (Object.keys(patch).length === 0) return { id: trip.id };

    if (rescheduled) writeScheduleLocks(tx, now, scope.operatorId, resources, locks);
    tx.update(Collections.TRIPS, trip.id, { ...patch, updatedAt: now, updatedBy: actor.uid });
    if (input.delayMinutes !== undefined && input.delayMinutes !== trip.delayMinutes) {
      writeTripEvent(
        tx,
        deps.newId(),
        now,
        ctx,
        trip,
        TripEventType.DELAY_REPORTED,
        null,
        null,
        `Delay ${input.delayMinutes} minutes`,
      );
      if (input.delayMinutes > 0) {
        writeOutbox(tx, now, deps.newId(), {
          type: OutboxEventType.TRIP_DELAYED,
          operatorId: trip.operatorId,
          aggregateType: 'trip',
          aggregateId: trip.id,
          payload: { delayMinutes: input.delayMinutes },
          correlationId: ctx.audit.correlationId,
        });
      }
    }
    audit(tx, ctx, {
      action: 'trips.updateTrip',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before,
      after: patch,
    });
    return { id: trip.id };
  });
}

// ---------------------------------------------------------------- trips-assignResources

export async function assignResources(
  deps: Deps,
  ctx: ServiceCtx,
  input: AssignTripResourcesInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    if (trip.status === TripStatus.COMPLETED || trip.status === TripStatus.CANCELLED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'Resources cannot be changed on a finished trip',
        { status: trip.status },
      );
    }

    const busId = input.busId === undefined ? trip.busId : input.busId;
    const driverUid = input.driverUid === undefined ? trip.driverUid : input.driverUid;
    const conductorUid = input.conductorUid === undefined ? trip.conductorUid : input.conductorUid;

    const bus = busId ? await loadActiveBus(tx, scope.operatorId, busId) : null;
    const layout = bus ? await loadLayout(tx, scope.operatorId, bus.seatLayoutId) : null;
    await assertCrew(tx, scope.operatorId, driverUid, Role.DRIVER);
    await assertCrew(tx, scope.operatorId, conductorUid, Role.CONDUCTOR);

    const layoutChanged = layout !== null && layout.id !== trip.seatLayoutId;
    if (layoutChanged) {
      const existing = await readSeatLabels(tx, trip.id);
      const missing = [...existing].filter((label) => !layout.seatLabels.includes(label));
      if (missing.length > 0) {
        throw new AppError(
          AppErrorCode.RESOURCE_IN_USE,
          'The new bus layout does not contain every seat already materialised on this trip',
          { seatLabels: missing },
        );
      }
    }

    const resources = resourcesFor(busId, driverUid, conductorUid);
    const locks = await readScheduleLocks(tx, resources);
    await assertNoScheduleOverlap(tx, {
      resources,
      startMs: trip.departureAt.toMillis(),
      endMs: trip.arrivalEta.toMillis(),
      excludeTripId: trip.id,
    });

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const set = (field: string, value: unknown, current: unknown): void => {
      if (JSON.stringify(current) === JSON.stringify(value)) return;
      before[field] = current;
      patch[field] = value;
    };
    set('busId', bus?.id ?? null, trip.busId);
    set('busRegistration', bus?.registrationNumber ?? null, trip.busRegistration);
    set('busType', bus?.busType ?? null, trip.busType);
    set('amenities', (bus?.amenities ?? []) as Amenity[], trip.amenities);
    set('seatLayoutId', layout?.id ?? trip.seatLayoutId, trip.seatLayoutId);
    set('seatCapacity', layout?.seatCount ?? trip.seatCapacity, trip.seatCapacity);
    set('driverUid', driverUid, trip.driverUid);
    set('conductorUid', conductorUid, trip.conductorUid);
    set(
      'crewUids',
      [driverUid, conductorUid].filter((u): u is string => Boolean(u)),
      trip.crewUids,
    );

    writeScheduleLocks(tx, now, scope.operatorId, resources, locks);
    if (Object.keys(patch).length > 0) {
      tx.update(Collections.TRIPS, trip.id, { ...patch, updatedAt: now, updatedBy: actor.uid });
      if ('busId' in patch) {
        writeTripEvent(
          tx,
          deps.newId(),
          now,
          ctx,
          trip,
          TripEventType.BUS_ASSIGNED,
          null,
          null,
          null,
        );
      }
      if ('driverUid' in patch || 'conductorUid' in patch) {
        writeTripEvent(
          tx,
          deps.newId(),
          now,
          ctx,
          trip,
          TripEventType.CREW_ASSIGNED,
          null,
          null,
          null,
        );
      }
    }
    audit(tx, ctx, {
      action: 'trips.assignResources',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before,
      after: patch,
    });
    return { id: trip.id };
  });
}

// ---------------------------------------------------------------- trips-publishTrip

export async function publishTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: PublishTripInput,
): Promise<{ id: string; status: TripStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    // Idempotent: re-publishing a scheduled trip must not duplicate seats.
    if (trip.status === TripStatus.SCHEDULED && trip.isPublic) {
      return { id: trip.id, status: trip.status };
    }
    assertTransition('trip', TRIP_TRANSITIONS, trip.status, TripStatus.SCHEDULED);
    if (!trip.busId) {
      throw new AppError(
        AppErrorCode.VALIDATION_FAILED,
        'A bus must be assigned before publishing',
        undefined,
        { busId: ['Required'] },
      );
    }
    const layout = await loadLayout(tx, scope.operatorId, trip.seatLayoutId);
    const existing = await readSeatLabels(tx, trip.id);

    writeSeats(tx, trip, layout, now, existing);
    tx.update(Collections.TRIPS, trip.id, {
      status: TripStatus.SCHEDULED,
      isPublic: true,
      seatLayoutId: layout.id,
      seatCapacity: layout.seatCount,
      seatsAvailable: Math.max(0, layout.seatCount - trip.seatsBooked),
      updatedAt: now,
      updatedBy: actor.uid,
    });
    if (!layout.inUse) {
      tx.update(Collections.SEAT_LAYOUTS, layout.id, {
        inUse: true,
        updatedAt: now,
        updatedBy: actor.uid,
      });
    }
    writeTripEvent(
      tx,
      deps.newId(),
      now,
      ctx,
      trip,
      TripEventType.STATUS_CHANGED,
      trip.status,
      TripStatus.SCHEDULED,
      null,
    );
    audit(tx, ctx, {
      action: 'trips.publishTrip',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: trip.status, isPublic: trip.isPublic },
      after: { status: TripStatus.SCHEDULED, isPublic: true, seatCount: layout.seatCount },
    });
    return { id: trip.id, status: TripStatus.SCHEDULED };
  });
}

// ---------------------------------------------------------------- trips-cancelTrip

export async function cancelTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: CancelTripInput,
): Promise<{ id: string; status: TripStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    if (trip.status === TripStatus.CANCELLED) return { id: trip.id, status: trip.status };
    assertTransition('trip', TRIP_TRANSITIONS, trip.status, TripStatus.CANCELLED);

    const seats = await tx.query<TripSeatDoc>(tripSeatsPath(trip.id), []);
    const holds = await tx.query<{ id: string; status: string }>(Collections.SEAT_HOLDS, [
      { field: 'tripId', op: '==', value: trip.id },
      { field: 'status', op: '==', value: 'ACTIVE' },
    ]);

    tx.update(Collections.TRIPS, trip.id, {
      status: TripStatus.CANCELLED,
      isPublic: false,
      cancelledAt: now,
      cancelReason: input.reason,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    for (const hold of holds) {
      tx.update(Collections.SEAT_HOLDS, hold.id, {
        status: 'RELEASED',
        releasedAt: now,
        releaseReason: 'TRIP_CANCELLED',
      });
    }
    for (const seat of seats) {
      if (seat.status !== SeatStatus.HELD) continue;
      tx.update(tripSeatsPath(trip.id), seat.seatLabel, {
        status: SeatStatus.AVAILABLE,
        holdId: null,
        holdExpiresAt: null,
        version: seat.version + 1,
        updatedAt: now,
      });
    }
    writeTripEvent(
      tx,
      deps.newId(),
      now,
      ctx,
      trip,
      TripEventType.STATUS_CHANGED,
      trip.status,
      TripStatus.CANCELLED,
      input.reason,
    );
    writeOutbox(tx, now, deps.newId(), {
      type: OutboxEventType.TRIP_CANCELLED,
      operatorId: trip.operatorId,
      aggregateType: 'trip',
      aggregateId: trip.id,
      payload: { reason: input.reason },
      correlationId: ctx.audit.correlationId,
    });
    audit(tx, ctx, {
      action: 'trips.cancelTrip',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: trip.status },
      after: { status: TripStatus.CANCELLED },
      reason: input.reason,
    });
    return { id: trip.id, status: TripStatus.CANCELLED };
  });
}

// ---------------------------------------------------------------- trips-searchTrips

export interface TripSearchResult {
  tripId: string;
  operatorId: string;
  operatorName: string;
  operatorLogoUrl: string | null;
  departureAt: string;
  arrivalAt: string;
  boardingStopId: string;
  boardingStationName: string;
  alightingStopId: string;
  alightingStationName: string;
  durationMinutes: number;
  seatsAvailable: number;
  fareMinor: number;
  currency: 'ZMW';
  busType: string | null;
  amenities: string[];
}

/**
 * Public search: only `isPublic` trips in a bookable status with an open booking window and
 * an ACTIVE operator. Returns no PII (no passenger, contact or crew data).
 */
export async function searchTrips(
  deps: Deps,
  input: SearchTripsInput,
): Promise<{ results: TripSearchResult[] }> {
  const now = nowOf(deps);
  const key = `${input.fromCityId}__${input.toCityId}__${input.date}`;
  const trips = await deps.store.query<TripDoc>(Collections.TRIPS, [
    { field: 'searchKeys', op: 'array-contains', value: key },
  ]);

  const operatorIds = [...new Set(trips.map((t) => t.operatorId))];
  const operators = new Map<string, OperatorDoc>();
  for (const id of operatorIds) {
    const op = await deps.store.get<OperatorDoc>(Collections.OPERATORS, id);
    if (op) operators.set(id, op);
  }

  const results: TripSearchResult[] = [];
  for (const trip of trips) {
    if (!trip.isPublic || !BOOKABLE_TRIP_STATUSES.includes(trip.status)) continue;
    if (now.toMillis() < trip.bookingOpensAt.toMillis()) continue;
    if (now.toMillis() > trip.bookingClosesAt.toMillis()) continue;
    const operator = operators.get(trip.operatorId);
    if (!operator || operator.status !== OperatorStatus.ACTIVE) continue;
    if (input.operatorIds && !input.operatorIds.includes(trip.operatorId)) continue;
    if (trip.seatsAvailable < input.passengers) continue;

    const boarding = trip.stops.find((s) => s.cityId === input.fromCityId && s.allowBoarding);
    const alighting = [...trip.stops]
      .reverse()
      .find((s) => s.cityId === input.toCityId && s.allowAlighting);
    if (!boarding || !alighting || boarding.seq >= alighting.seq) continue;

    let fareMinor: number;
    try {
      fareMinor = fareFor(trip, boarding.stopId, alighting.stopId);
    } catch {
      continue;
    }
    if (input.maxPriceMinor !== undefined && fareMinor > input.maxPriceMinor) continue;

    const localTime = lusakaLocalTimeOf(trip.departureAt.toMillis());
    if (input.departAfterLocal && localTime < input.departAfterLocal) continue;
    if (input.departBeforeLocal && localTime > input.departBeforeLocal) continue;

    results.push({
      tripId: trip.id,
      operatorId: trip.operatorId,
      operatorName: trip.operatorName,
      operatorLogoUrl: trip.operatorLogoPath,
      departureAt: toIso(trip.departureAt),
      arrivalAt: toIso(trip.arrivalEta),
      boardingStopId: boarding.stopId,
      boardingStationName: boarding.stationName,
      alightingStopId: alighting.stopId,
      alightingStationName: alighting.stationName,
      durationMinutes: Math.max(
        0,
        Math.round(
          (alighting.scheduledArrivalAt.toMillis() - boarding.scheduledDepartureAt.toMillis()) /
            MINUTE_MS,
        ),
      ),
      seatsAvailable: trip.seatsAvailable,
      fareMinor,
      currency: 'ZMW',
      busType: trip.busType,
      amenities: [...trip.amenities],
    });
  }

  const byDeparture = (a: TripSearchResult, b: TripSearchResult): number =>
    a.departureAt.localeCompare(b.departureAt);
  results.sort((a, b) => {
    if (input.sort === 'PRICE') return a.fareMinor - b.fareMinor || byDeparture(a, b);
    if (input.sort === 'DURATION')
      return a.durationMinutes - b.durationMinutes || byDeparture(a, b);
    return byDeparture(a, b);
  });
  return { results };
}

// ------------------------------------------------------------------ Week 4: crew trip actions

export type TripActionInput = z.infer<typeof tripActionInput>;
export type AdvanceTripStatusInput = z.infer<typeof advanceTripStatusInput>;
export type ReportDelayInput = z.infer<typeof reportDelayInput>;

/** Crew may act only on a trip they are assigned to; managers may act on any tenant trip. */
function assertCrewAssigned(ctx: ServiceCtx, trip: TripDoc): void {
  if (ctx.actor.permissions.has(Permission.TRIP_MANAGE)) return;
  if (!trip.crewUids.includes(ctx.actor.uid)) {
    throw new AppError(AppErrorCode.NOT_ASSIGNED_TO_TRIP, 'You are not assigned to this trip');
  }
}

async function changeTripStatus(
  deps: Deps,
  ctx: ServiceCtx,
  tripId: string,
  toStatus: TripStatus,
  notes: string | null,
): Promise<{ id: string; status: TripStatus }> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    assertCrewAssigned(ctx, trip);
    if (trip.status === toStatus) return { id: trip.id, status: trip.status };
    assertTransition('trip', TRIP_TRANSITIONS, trip.status, toStatus);

    const patch: Record<string, unknown> = {
      status: toStatus,
      isPublic: toStatus !== TripStatus.COMPLETED && toStatus !== TripStatus.CANCELLED,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };
    if (toStatus === TripStatus.IN_TRANSIT) patch.departedAt = now;
    if (toStatus === TripStatus.ARRIVED) patch.arrivedAt = now;
    if (toStatus === TripStatus.COMPLETED) patch.completedAt = now;
    tx.update(Collections.TRIPS, trip.id, patch);

    writeTripEvent(
      tx,
      deps.newId(),
      now,
      ctx,
      trip,
      TripEventType.STATUS_CHANGED,
      trip.status,
      toStatus,
      notes,
    );
    return { id: trip.id, status: toStatus };
  });
}

/** SCHEDULED -> BOARDING. */
export async function startTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: TripActionInput,
): Promise<{ id: string; status: TripStatus }> {
  return changeTripStatus(deps, ctx, input.tripId, TripStatus.BOARDING, null);
}

/** BOARDING -> IN_TRANSIT -> ARRIVED (each step validated by the trip state machine). */
export async function advanceTripStatus(
  deps: Deps,
  ctx: ServiceCtx,
  input: AdvanceTripStatusInput,
): Promise<{ id: string; status: TripStatus }> {
  return changeTripStatus(deps, ctx, input.tripId, input.toStatus as TripStatus, null);
}

/** ARRIVED -> COMPLETED. */
export async function completeTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: TripActionInput,
): Promise<{ id: string; status: TripStatus }> {
  return changeTripStatus(deps, ctx, input.tripId, TripStatus.COMPLETED, null);
}

/** Records a delay against the trip and appends a DELAY_REPORTED event. */
export async function reportDelay(
  deps: Deps,
  ctx: ServiceCtx,
  input: ReportDelayInput,
): Promise<{ id: string }> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    assertCrewAssigned(ctx, trip);
    if (trip.status === TripStatus.COMPLETED || trip.status === TripStatus.CANCELLED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Trip is ${trip.status}; a delay cannot be reported`,
      );
    }

    tx.update(Collections.TRIPS, trip.id, {
      delayMinutes: input.delayMinutes,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    writeTripEvent(
      tx,
      deps.newId(),
      now,
      ctx,
      trip,
      TripEventType.DELAY_REPORTED,
      null,
      null,
      `${input.delayMinutes} min: ${input.reason}`,
    );
    return { id: trip.id };
  });
}
