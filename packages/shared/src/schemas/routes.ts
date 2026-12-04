/** Week 1 — routes and stops. */
import { z } from 'zod';
import { RECORD_STATUS_VALUES } from '../enums.js';
import {
  docId,
  idResult,
  nonEmptyText,
  positiveAmountMinor,
  reason,
  shortCode,
  targetOperatorId,
} from './common.js';

export const MAX_ROUTE_STOPS = 30;

export const routeStopInput = z.strictObject({
  /** Stable id within the route, e.g. "s1". Keep ids when editing so fares stay valid. */
  stopId: z.string().regex(/^[a-z0-9]{1,8}$/, 'Lowercase alphanumeric, max 8'),
  stationId: docId,
  arrivalOffsetMinutes: z
    .number()
    .int()
    .min(0)
    .max(72 * 60),
  departureOffsetMinutes: z
    .number()
    .int()
    .min(0)
    .max(72 * 60),
  distanceFromOriginKm: z.number().min(0).max(5000),
  allowBoarding: z.boolean(),
  allowAlighting: z.boolean(),
});
export type RouteStopInput = z.infer<typeof routeStopInput>;

export const fareRuleInput = z.strictObject({
  fromStopId: z.string(),
  toStopId: z.string(),
  amountMinor: positiveAmountMinor,
});
export type FareRuleInput = z.infer<typeof fareRuleInput>;

/**
 * Stops are ordered by array position (seq assigned server-side). First stop = origin
 * (boarding only, offsets 0), last = destination (alighting only). Offsets and distances are
 * non-decreasing; departure >= arrival at each stop. Every fare goes forward between a
 * boarding stop and an alighting stop, and an origin -> destination fare is required.
 * cityId per stop is resolved from the station server-side.
 */
export const routeDefinition = z
  .strictObject({
    code: shortCode,
    name: nonEmptyText(120),
    stops: z.array(routeStopInput).min(2).max(MAX_ROUTE_STOPS),
    fares: z.array(fareRuleInput).min(1).max(500),
  })
  .superRefine((r, ctx) => {
    const index = new Map<string, number>();
    r.stops.forEach((s, i) => {
      if (index.has(s.stopId)) {
        ctx.addIssue({ code: 'custom', path: ['stops', i, 'stopId'], message: 'Duplicate stopId' });
      }
      index.set(s.stopId, i);
      if (s.departureOffsetMinutes < s.arrivalOffsetMinutes) {
        ctx.addIssue({ code: 'custom', path: ['stops', i], message: 'Departure before arrival' });
      }
      const prev = r.stops[i - 1];
      if (prev) {
        if (s.arrivalOffsetMinutes < prev.departureOffsetMinutes) {
          ctx.addIssue({
            code: 'custom',
            path: ['stops', i],
            message: 'Stop times must not go backwards',
          });
        }
        if (s.distanceFromOriginKm < prev.distanceFromOriginKm) {
          ctx.addIssue({
            code: 'custom',
            path: ['stops', i],
            message: 'Distances must not go backwards',
          });
        }
      }
    });
    const first = r.stops[0];
    const last = r.stops[r.stops.length - 1];
    if (
      first &&
      (first.arrivalOffsetMinutes !== 0 || first.distanceFromOriginKm !== 0 || !first.allowBoarding)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['stops', 0],
        message: 'Origin must be at offset 0 and allow boarding',
      });
    }
    if (last && !last.allowAlighting) {
      ctx.addIssue({
        code: 'custom',
        path: ['stops', r.stops.length - 1],
        message: 'Destination must allow alighting',
      });
    }
    const seen = new Set<string>();
    r.fares.forEach((f, i) => {
      const from = index.get(f.fromStopId);
      const to = index.get(f.toStopId);
      if (from === undefined || to === undefined) {
        ctx.addIssue({ code: 'custom', path: ['fares', i], message: 'Unknown stopId' });
        return;
      }
      if (from >= to)
        ctx.addIssue({ code: 'custom', path: ['fares', i], message: 'Fare must go forward' });
      if (!r.stops[from]?.allowBoarding || !r.stops[to]?.allowAlighting) {
        ctx.addIssue({
          code: 'custom',
          path: ['fares', i],
          message: 'Fare stops must allow boarding/alighting',
        });
      }
      const key = `${f.fromStopId}>${f.toStopId}`;
      if (seen.has(key))
        ctx.addIssue({ code: 'custom', path: ['fares', i], message: 'Duplicate fare' });
      seen.add(key);
    });
    if (first && last && !seen.has(`${first.stopId}>${last.stopId}`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fares'],
        message: 'Origin to destination fare required',
      });
    }
  });
export type RouteDefinition = z.infer<typeof routeDefinition>;

export const createRouteInput = z.strictObject({ targetOperatorId, route: routeDefinition });
export type CreateRouteInput = z.infer<typeof createRouteInput>;
export const createRouteOutput = idResult;

/** routes-updateRoute. Existing trips keep their fare/stop snapshot; only new trips use the update. */
export const updateRouteInput = z.strictObject({
  targetOperatorId,
  routeId: docId,
  route: routeDefinition,
});
export type UpdateRouteInput = z.infer<typeof updateRouteInput>;
export const updateRouteOutput = idResult;

export const setRouteStatusInput = z.strictObject({
  targetOperatorId,
  routeId: docId,
  status: z.enum(RECORD_STATUS_VALUES),
  reason,
});
export type SetRouteStatusInput = z.infer<typeof setRouteStatusInput>;
export const setRouteStatusOutput = idResult.extend({ status: z.enum(RECORD_STATUS_VALUES) });
