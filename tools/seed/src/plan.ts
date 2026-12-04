import { generateCities } from './generators/cities.js';
import { generateEmployees } from './generators/employees.js';
import { generateFleet } from './generators/fleet.js';
import { generateOperators } from './generators/operators.js';
import { generateRoutes } from './generators/routes.js';
import {
  generateBookings,
  generateGps,
  generateParcels,
  generatePayments,
  generateTrips,
} from './generators/later-weeks.js';
import { newContext, type SeedContext } from './support.js';

export interface GeneratorInfo {
  name: string;
  week: number;
  /** false = TODO stub (writes nothing). */
  implemented: boolean;
  run: (ctx: SeedContext) => void;
}

/** Order matters: later generators read documents written by earlier ones. */
export const GENERATORS: readonly GeneratorInfo[] = [
  { name: 'cities', week: 1, implemented: true, run: generateCities },
  { name: 'operators', week: 1, implemented: true, run: generateOperators },
  { name: 'employees', week: 1, implemented: true, run: generateEmployees },
  { name: 'fleet', week: 1, implemented: true, run: generateFleet },
  { name: 'routes', week: 1, implemented: true, run: generateRoutes },
  { name: 'trips', week: 2, implemented: false, run: generateTrips },
  { name: 'bookings', week: 2, implemented: false, run: generateBookings },
  { name: 'payments', week: 3, implemented: false, run: generatePayments },
  { name: 'gps', week: 4, implemented: false, run: generateGps },
  { name: 'parcels', week: 5, implemented: false, run: generateParcels },
];

/** Pure and deterministic: builds the whole dataset in memory. No I/O. */
export function buildPlan(): SeedContext {
  const ctx = newContext();
  for (const g of GENERATORS) g.run(ctx);
  return ctx;
}

export function countByKind(ctx: SeedContext): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of ctx.docs.values()) out[d.kind] = (out[d.kind] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
