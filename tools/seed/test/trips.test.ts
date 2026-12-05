import { describe, expect, it } from 'vitest';
import { Collections, Subcollections, lusakaDateKey, type TripDoc } from '@bus-it/shared';
import { buildPlan } from '../src/plan.js';
import { addDays, DEPARTURE_TIMES, lusakaMinuteOfDay } from '../src/generators/trips.js';
import { validatePlan } from '../src/validate.js';
import { findBusOverlaps } from '../src/validate-trips.js';

const BASE = '2026-12-05';
const plan = buildPlan({ live: true, baseDate: BASE });
const trips = [...plan.docs.values()]
  .filter((d) => d.kind === Collections.TRIPS)
  .map((d) => d.data as unknown as TripDoc);

describe('trips generator', () => {
  it('creates 30 trips: 3 per route, across 3 operators and 10 routes', () => {
    expect(trips).toHaveLength(30);
    expect(new Set(trips.map((t) => t.routeId)).size).toBe(10);
    expect(new Set(trips.map((t) => t.operatorId)).size).toBe(3);
  });

  it('departs within the next 14 days from the base date, between 05:00 and 22:00 Lusaka', () => {
    const last = addDays(BASE, 14);
    for (const t of trips) {
      expect(t.serviceDate > BASE && t.serviceDate <= last).toBe(true);
      expect(t.serviceDate).toBe(lusakaDateKey(new Date(t.departureAt.toMillis())));
      const m = lusakaMinuteOfDay(t.departureAt.toMillis());
      expect(m).toBeGreaterThanOrEqual(5 * 60);
      expect(m).toBeLessThanOrEqual(22 * 60);
    }
    for (const time of DEPARTURE_TIMES) expect(time >= '05:00' && time <= '22:00').toBe(true);
  });

  it('never overlaps a bus (incl. 60 min turnaround) and uses buses of the same operator', () => {
    expect(findBusOverlaps(trips)).toEqual([]);
    for (const t of trips) {
      const bus = plan.docs.get(`${Collections.BUSES}/${t.busId}`)!.data;
      expect(bus.operatorId).toBe(t.operatorId);
      expect(bus.status).toBe('ACTIVE');
    }
  });

  it('the overlap detector catches a clash (not a no-op)', () => {
    const a = trips[0]!;
    const clash = { ...a, id: 'dup' };
    expect(findBusOverlaps([a, clash])).toEqual([[a.id, 'dup']]);
  });

  it('is published shaped: SCHEDULED, public, no crew, fares from the route', () => {
    for (const t of trips) {
      expect(t.status).toBe('SCHEDULED');
      expect(t.isPublic).toBe(true);
      expect(t.crewUids).toEqual([]);
      expect(t.driverUid).toBeNull();
      const route = plan.docs.get(`${Collections.ROUTES}/${t.routeId}`)!.data;
      expect(t.fares).toEqual(route.fares);
      expect(t.searchKeys.length).toBeGreaterThan(0);
    }
  });

  it('materialises exactly the layout seats, all AVAILABLE, with matching counters', () => {
    for (const t of trips) {
      const layout = plan.docs.get(`${Collections.SEAT_LAYOUTS}/${t.seatLayoutId}`)!.data;
      expect(layout.inUse).toBe(true);
      const prefix = `${Collections.TRIPS}/${t.id}/${Subcollections.TRIP_SEATS}/`;
      const seats = [...plan.docs.values()].filter((d) => d.path.startsWith(prefix));
      expect(seats).toHaveLength(layout.seatCount as number);
      expect(seats.map((s) => s.data.seatLabel).sort()).toEqual(
        [...(layout.seatLabels as string[])].sort(),
      );
      for (const s of seats) {
        expect(s.data.status).toBe('AVAILABLE');
        expect(s.data.holdId).toBeNull();
        expect(Object.keys(s.data)).not.toContain('holderUid');
      }
      expect(t.seatCapacity).toBe(layout.seatCount);
      expect(t.seatsAvailable).toBe(layout.seatCount);
      expect(t.seatsBooked).toBe(0);
    }
  });

  it('bumps the bus schedule lock once per trip', () => {
    const perBus = new Map<string, number>();
    for (const t of trips) perBus.set(t.busId!, (perBus.get(t.busId!) ?? 0) + 1);
    for (const [busId, n] of perBus)
      expect(plan.docs.get(`${Collections.SCHEDULE_LOCKS}/BUS__${busId}`)!.data.version).toBe(n);
  });

  it('has deterministic ids: same base date, identical documents; new date, new ids', () => {
    const again = buildPlan({ live: true, baseDate: BASE });
    expect(JSON.stringify([...again.docs.entries()])).toBe(
      JSON.stringify([...plan.docs.entries()]),
    );
    const other = buildPlan({ live: true, baseDate: '2026-12-06' });
    const ids = new Set(trips.map((t) => t.id));
    const otherIds = [...other.docs.values()]
      .filter((d) => d.kind === Collections.TRIPS)
      .map((d) => d.path.split('/')[1]!);
    expect(otherIds.every((id) => !ids.has(id))).toBe(true);
    expect(new Set(trips.map((t) => t.id)).size).toBe(30);
  });

  it('validates in both live and emulator mode, and rejects a bad base date', () => {
    expect(validatePlan(plan).errors).toEqual([]);
    expect(validatePlan(buildPlan({ baseDate: BASE })).errors).toEqual([]);
    expect(() => buildPlan({ baseDate: '2026-13-40' })).toThrow(/base date/);
  });

  it('validator catches corrupted trips (overlap, seats, counters)', () => {
    const bad = buildPlan({ live: true, baseDate: BASE });
    const [first, second] = [...bad.docs.values()].filter((d) => d.kind === Collections.TRIPS);
    second!.data.busId = first!.data.busId;
    second!.data.departureAt = first!.data.departureAt;
    second!.data.arrivalEta = first!.data.arrivalEta;
    first!.data.seatsAvailable = 1;
    bad.docs.delete(
      [...bad.docs.keys()].find((k) => k.startsWith(`trips/${first!.data.id as string}/seats/`))!,
    );
    const text = validatePlan(bad).errors.join('\n');
    expect(text).toMatch(/bus overlap/);
    expect(text).toMatch(/seat counters/);
    expect(text).toMatch(/seat docs do not match/);
  });
});
