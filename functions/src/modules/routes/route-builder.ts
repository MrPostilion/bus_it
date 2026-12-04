/** Pure route helpers: derive stops/fares/denormalised fields from a validated definition. */
import {
  AppErrorCode,
  type RouteDefinition,
  type RouteDoc,
  type RouteStop,
  type StationDoc,
} from '@bus-it/shared';
import { AppError } from '../../lib/errors.js';

export interface BuiltRoute {
  stops: RouteStop[];
  stationIds: string[];
  originCityId: string;
  destinationCityId: string;
  distanceKm: number;
  durationMinutes: number;
}

/**
 * Resolves each stop's station (must be loaded, ACTIVE, shared or owned by `operatorId`),
 * assigns seq and derives route-level fields. Fares are in integer ngwee (schema-validated).
 */
export function buildRouteStops(
  def: Pick<RouteDefinition, 'stops'>,
  stations: ReadonlyMap<string, StationDoc | null>,
  operatorId: string,
): BuiltRoute {
  const stops: RouteStop[] = def.stops.map((s, i) => {
    const st = stations.get(s.stationId);
    if (!st || st.status !== 'ACTIVE' || (st.operatorId !== null && st.operatorId !== operatorId)) {
      throw new AppError(AppErrorCode.NOT_FOUND, 'Station not found', { stationId: s.stationId });
    }
    return {
      stopId: s.stopId,
      seq: i,
      stationId: s.stationId,
      cityId: st.cityId,
      arrivalOffsetMinutes: s.arrivalOffsetMinutes,
      departureOffsetMinutes: s.departureOffsetMinutes,
      distanceFromOriginKm: s.distanceFromOriginKm,
      allowBoarding: s.allowBoarding,
      allowAlighting: s.allowAlighting,
    };
  });
  const first = stops[0] as RouteStop;
  const last = stops[stops.length - 1] as RouteStop;
  return {
    stops,
    stationIds: [...new Set(stops.map((s) => s.stationId))],
    originCityId: first.cityId,
    destinationCityId: last.cityId,
    distanceKm: last.distanceFromOriginKm,
    durationMinutes: last.arrivalOffsetMinutes,
  };
}

export const routeSummary = (
  r: Pick<RouteDoc, 'code' | 'name' | 'status'> & { stops: unknown[]; fares: unknown[] },
) => ({
  code: r.code,
  name: r.name,
  status: r.status,
  stopCount: r.stops.length,
  fareCount: r.fares.length,
});
