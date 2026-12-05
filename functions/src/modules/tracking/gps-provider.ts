/**
 * GPS provider port (FR-TRK-006).
 *
 * The crew app captures fixes on the device; this port exists so a server-side simulator can
 * drive the map in demos and tests without a real vehicle. The mock adapter refuses to run in
 * production (`assertNotProduction`) — it must never be mistaken for live tracking.
 *
 * MOCK — not for production.
 */
import { assertNotProduction } from '../../lib/config.js';
import { haversineMetres, type LatLng } from '@bus-it/shared';

export interface GpsFix {
  lat: number;
  lng: number;
  speedKph: number;
  headingDeg: number;
  accuracyM: number;
  batteryPct: number;
  recordedAtMs: number;
}

export interface GpsProvider {
  readonly name: string;
  /** Fixes for a trip between two instants, oldest first. */
  fixes(input: SimulateRouteInput): GpsFix[];
}

export interface SimulateRouteInput {
  from: LatLng;
  to: LatLng;
  startMs: number;
  endMs: number;
  /** Seconds between fixes; the crew app uses 15–30 s while moving. */
  intervalSeconds?: number;
  speedKph?: number;
}

export const DEFAULT_INTERVAL_SECONDS = 30;
export const DEFAULT_SIM_SPEED_KPH = 60;

/** Linear interpolation between two points; good enough for a demo track. */
function interpolate(from: LatLng, to: LatLng, t: number): LatLng {
  return { lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t };
}

function bearingDeg(from: LatLng, to: LatLng): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(dLng);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/** MOCK — not for production. Produces a straight-line track between two points. */
export function createMockGpsProvider(): GpsProvider {
  assertNotProduction('Mock GPS provider');
  return {
    name: 'mock',
    fixes(input: SimulateRouteInput): GpsFix[] {
      const intervalMs = (input.intervalSeconds ?? DEFAULT_INTERVAL_SECONDS) * 1000;
      const speedKph = input.speedKph ?? DEFAULT_SIM_SPEED_KPH;
      const span = Math.max(0, input.endMs - input.startMs);
      const heading = bearingDeg(input.from, input.to);
      const out: GpsFix[] = [];
      for (let t = 0; t <= span; t += intervalMs) {
        const ratio = span === 0 ? 1 : t / span;
        const at = interpolate(input.from, input.to, ratio);
        out.push({
          lat: Number(at.lat.toFixed(6)),
          lng: Number(at.lng.toFixed(6)),
          speedKph,
          headingDeg: heading,
          accuracyM: 8,
          batteryPct: Math.max(5, 100 - Math.floor(ratio * 40)),
          recordedAtMs: input.startMs + t,
        });
      }
      return out;
    },
  };
}

/** Total straight-line length of a simulated track, for tests and demo assertions. */
export function trackLengthMetres(from: LatLng, to: LatLng): number {
  return Math.round(haversineMetres(from, to));
}
