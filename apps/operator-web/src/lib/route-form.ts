/**
 * Pure route form model. Fares are typed in Kwacha and stored as ngwee through the shared money
 * helpers (`toMinor`); the result is validated with the shared `routeDefinition` schema.
 */
import {
  MAX_ROUTE_STOPS,
  MoneyError,
  routeDefinition,
  toMajorString,
  toMinor,
  type RouteDefinition,
  type RouteDoc,
} from '@bus-it/shared';

export interface StopRow {
  stopId: string;
  stationId: string;
  arrival: string;
  departure: string;
  distanceKm: string;
  allowBoarding: boolean;
  allowAlighting: boolean;
}

export interface RouteValues {
  code: string;
  name: string;
  stops: StopRow[];
  /** key `${fromStopId}>${toStopId}` -> Kwacha text */
  fares: Record<string, string>;
}

export const fareKey = (from: string, to: string): string => `${from}>${to}`;

/** Smallest unused "sN" id (stable ids are kept when editing so fares stay valid). */
export function nextStopId(stops: readonly { stopId: string }[]): string {
  const used = new Set(stops.map((s) => s.stopId));
  for (let n = 1; n <= MAX_ROUTE_STOPS + 5; n++) if (!used.has(`s${n}`)) return `s${n}`;
  return `s${used.size + 1}`;
}

export function emptyStop(stops: readonly { stopId: string }[]): StopRow {
  return {
    stopId: nextStopId(stops),
    stationId: '',
    arrival: '',
    departure: '',
    distanceKm: '',
    allowBoarding: true,
    allowAlighting: true,
  };
}

export function emptyRoute(): RouteValues {
  const first = {
    ...emptyStop([]),
    arrival: '0',
    departure: '0',
    distanceKm: '0',
    allowAlighting: false,
  };
  const last = { ...emptyStop([first]), allowBoarding: false };
  return { code: '', name: '', stops: [first, last], fares: {} };
}

/** Forward pairs between a boarding stop and a later alighting stop. */
export function farePairs(stops: readonly StopRow[]): { from: StopRow; to: StopRow }[] {
  const out: { from: StopRow; to: StopRow }[] = [];
  stops.forEach((from, i) => {
    if (!from.allowBoarding) return;
    for (const to of stops.slice(i + 1)) if (to.allowAlighting) out.push({ from, to });
  });
  return out;
}

export function routeToValues(doc: RouteDoc): RouteValues {
  return {
    code: doc.code,
    name: doc.name,
    stops: [...doc.stops]
      .sort((a, b) => a.seq - b.seq)
      .map((s) => ({
        stopId: s.stopId,
        stationId: s.stationId,
        arrival: String(s.arrivalOffsetMinutes),
        departure: String(s.departureOffsetMinutes),
        distanceKm: String(s.distanceFromOriginKm),
        allowBoarding: s.allowBoarding,
        allowAlighting: s.allowAlighting,
      })),
    fares: Object.fromEntries(
      doc.fares.map((f) => [fareKey(f.fromStopId, f.toStopId), toMajorString(f.amountMinor)]),
    ),
  };
}

const num = (s: string): number | null =>
  s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s);

export type BuildResult = { ok: true; route: RouteDefinition } | { ok: false; errors: string[] };

export function buildRoute(values: RouteValues): BuildResult {
  const errors: string[] = [];
  const stops = values.stops.map((s, i) => {
    const first = i === 0;
    const last = i === values.stops.length - 1;
    const arrival = first ? 0 : num(s.arrival);
    const departure = num(s.departure);
    const distance = first ? 0 : num(s.distanceKm);
    if (!s.stationId) errors.push(`Stop ${i + 1}: choose a station.`);
    if (arrival === null) errors.push(`Stop ${i + 1}: enter arrival minutes after departure.`);
    if (departure === null && !last) errors.push(`Stop ${i + 1}: enter departure minutes.`);
    if (distance === null) errors.push(`Stop ${i + 1}: enter distance from origin (km).`);
    return {
      stopId: s.stopId,
      stationId: s.stationId,
      arrivalOffsetMinutes: arrival ?? 0,
      // The destination does not depart; mirror its arrival.
      departureOffsetMinutes: last ? (arrival ?? 0) : (departure ?? 0),
      distanceFromOriginKm: distance ?? 0,
      allowBoarding: first ? true : last ? false : s.allowBoarding,
      allowAlighting: first ? false : last ? true : s.allowAlighting,
    };
  });
  const fares: { fromStopId: string; toStopId: string; amountMinor: number }[] = [];
  for (const { from, to } of farePairs(values.stops)) {
    const raw = values.fares[fareKey(from.stopId, to.stopId)] ?? '';
    if (raw.trim() === '') continue;
    try {
      fares.push({ fromStopId: from.stopId, toStopId: to.stopId, amountMinor: toMinor(raw) });
    } catch (e) {
      errors.push(
        `Fare ${from.stopId} to ${to.stopId}: ${e instanceof MoneyError ? 'enter a Kwacha amount like 250 or 250.50' : 'invalid'}.`,
      );
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const parsed = routeDefinition.safeParse({ code: values.code, name: values.name, stops, fares });
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) =>
        i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message,
      ),
    };
  }
  // Return the input shape (code upper-cased by the schema transform).
  return { ok: true, route: parsed.data };
}

export function routeTotals(values: RouteValues): {
  durationMinutes: number | null;
  distanceKm: number | null;
} {
  const last = values.stops[values.stops.length - 1];
  if (!last) return { durationMinutes: null, distanceKm: null };
  return { durationMinutes: num(last.arrival), distanceKm: num(last.distanceKm) };
}
