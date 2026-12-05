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
} from './generators/later-weeks.js';
import { generateTrips } from './generators/trips.js';
import { newContext, type PlanOptions, type SeedContext } from './support.js';

export interface GeneratorInfo {
  name: string;
  week: number;
  /** false = TODO stub (writes nothing). */
  implemented: boolean;
  /** true = writes person-related data (users, employees, Auth); skipped in live mode. */
  people?: boolean;
  run: (ctx: SeedContext) => void;
}

/** Order matters: later generators read documents written by earlier ones. */
export const GENERATORS: readonly GeneratorInfo[] = [
  { name: 'cities', week: 1, implemented: true, run: generateCities },
  { name: 'operators', week: 1, implemented: true, run: generateOperators },
  { name: 'employees', week: 1, implemented: true, people: true, run: generateEmployees },
  { name: 'fleet', week: 1, implemented: true, run: generateFleet },
  { name: 'routes', week: 1, implemented: true, run: generateRoutes },
  { name: 'trips', week: 2, implemented: true, run: generateTrips },
  { name: 'bookings', week: 2, implemented: false, run: generateBookings },
  { name: 'payments', week: 3, implemented: false, run: generatePayments },
  { name: 'gps', week: 4, implemented: false, run: generateGps },
  { name: 'parcels', week: 5, implemented: false, run: generateParcels },
];

/** Pure and deterministic: builds the whole dataset in memory. No I/O. */
export function buildPlan(opts: PlanOptions = {}): SeedContext {
  const ctx = newContext(opts);
  for (const g of GENERATORS) {
    if (ctx.live && g.people) continue;
    g.run(ctx);
  }
  return ctx;
}

export function countByKind(ctx: SeedContext): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of ctx.docs.values()) out[d.kind] = (out[d.kind] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
