/**
 * Building blocks shared by all generators: deterministic time, geo points, ids, fake
 * people and the SeedContext that generators append planned documents to.
 */
import { lusakaDateKey, type GeoPointLike, type TimestampLike } from '@bus-it/shared';

/** Fixed "now" for every seeded audit field, so reruns write byte-identical documents. */
export const SEED_EPOCH_MS = Date.UTC(2026, 11, 1, 8, 0, 0);
export const SEED_ACTOR = 'system:seed';
export const SEED_VERSION = 'bus-it-demo-v1';

export class Ts implements TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  constructor(readonly ms: number) {
    this.seconds = Math.floor(ms / 1000);
    this.nanoseconds = (ms % 1000) * 1_000_000;
  }
  toMillis(): number {
    return this.ms;
  }
  toJSON(): { seconds: number; nanoseconds: number } {
    return { seconds: this.seconds, nanoseconds: this.nanoseconds };
  }
}
export const ts = (ms: number): Ts => new Ts(ms);
export const SEED_TS = ts(SEED_EPOCH_MS);
export const addMinutes = (t: Ts, minutes: number): Ts => ts(t.ms + minutes * 60_000);

export class GeoPt implements GeoPointLike {
  constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Invalid GeoPoint');
  }
}

export interface AuditedFields {
  schemaVersion: number;
  createdAt: Ts;
  createdBy: string;
  updatedAt: Ts;
  updatedBy: string;
}
export const audited = (): AuditedFields => ({
  schemaVersion: 1,
  createdAt: SEED_TS,
  createdBy: SEED_ACTOR,
  updatedAt: SEED_TS,
  updatedBy: SEED_ACTOR,
});

/**
 * Synthetic phone numbers. All seeded numbers are `+26097000NNNN`: valid Zambian mobile
 * shape (+260 97 xxxxxxx) but with a `000` subscriber prefix we do not expect to be
 * allocated. They are NOT guaranteed unassigned: never send SMS to them outside the emulator.
 */
export const FAKE_PHONE_REGEX = /^\+26097000\d{4}$/;
export function fakePhone(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error(`fakePhone out of range: ${n}`);
  return `+26097000${String(n).padStart(4, '0')}`;
}

export const DEMO_EMAIL_DOMAIN = 'demo.bus-it.test';
export const DEMO_PASSWORD = 'DemoPass!2026';

const FIRST = [
  'Chanda',
  'Mwansa',
  'Bwalya',
  'Natasha',
  'Thandiwe',
  'Kondwani',
  'Mutale',
  'Chileshe',
  'Temwani',
  'Lubuto',
  'Namukolo',
  'Mapalo',
  'Chola',
  'Musonda',
  'Zione',
  'Tiyamike',
  'Nkandu',
  'Pumulo',
  'Chipo',
  'Mercy',
  'Joseph',
  'Grace',
  'Patrick',
  'Esther',
  'Brian',
  'Ruth',
  'Kelvin',
  'Monica',
  'Emmanuel',
  'Ireen',
];
const LAST = [
  'Mumba',
  'Phiri',
  'Banda',
  'Tembo',
  'Zulu',
  'Mwale',
  'Lungu',
  'Sakala',
  'Chirwa',
  'Siame',
  'Kunda',
  'Daka',
  'Ngoma',
  'Simwanza',
  'Chisha',
  'Kapambwe',
  'Mubanga',
  'Sichone',
  'Hamoonga',
  'Mutemwa',
  'Chilufya',
  'Kangwa',
  'Mukuka',
  'Nyirenda',
  'Shamapani',
];
/** Fictional names composed from common-name pools by index. Any match with a real person is coincidence. */
export function fakeName(i: number): string {
  return `${FIRST[(i * 7 + 3) % FIRST.length]} ${LAST[(i * 11 + 5) % LAST.length]}`;
}

/** Small deterministic PRNG (mulberry32) seeded from a string. */
export function rngFrom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PlannedDoc {
  /** Full Firestore path, e.g. `cities/lusaka` or `trips/t1/seats/1A`. */
  path: string;
  /** Validator key: a collection name, or `parent/sub` for subcollections. */
  kind: string;
  data: Record<string, unknown>;
}

export interface PlannedAuthUser {
  uid: string;
  email: string | null;
  phoneNumber: string | null;
  displayName: string;
  /** Emulator-only password (email users). */
  password: string | null;
  /** Custom claims per ADR 0005; null = no claims (customers). */
  claims: { role: string; operatorId: string | null; cv: number } | null;
}

export interface SeedContext {
  docs: Map<string, PlannedDoc>;
  authUsers: PlannedAuthUser[];
  /** Live dev mode: no people (users, employees, Auth users, crew assignments) are generated. */
  live: boolean;
  /** Africa/Lusaka calendar date (YYYY-MM-DD) that trip dates are offset from. */
  baseDate: string;
}
export interface PlanOptions {
  live?: boolean;
  /** YYYY-MM-DD in Africa/Lusaka; default today in Lusaka. */
  baseDate?: string;
}
export const newContext = (opts: PlanOptions = {}): SeedContext => ({
  docs: new Map(),
  authUsers: [],
  live: opts.live ?? false,
  baseDate: opts.baseDate ?? lusakaDateKey(new Date()),
});

/** Adds a document at its full path. Throws on duplicates (ids must be deterministic and unique). */
export function put<T extends object>(ctx: SeedContext, kind: string, path: string, data: T): T {
  if (ctx.docs.has(path)) throw new Error(`Duplicate planned document: ${path}`);
  ctx.docs.set(path, { path, kind, data: data as Record<string, unknown> });
  return data;
}
/** Top-level documents: `putTop(ctx, Collections.CITIES, 'lusaka', doc)`. */
export function putTop<T extends object>(
  ctx: SeedContext,
  collection: string,
  id: string,
  data: T,
): T {
  return put(ctx, collection, `${collection}/${id}`, data);
}

export function all<T>(ctx: SeedContext, kind: string): T[] {
  const out: T[] = [];
  for (const d of ctx.docs.values()) if (d.kind === kind) out.push(d.data as T);
  return out;
}
export function get<T>(ctx: SeedContext, kind: string, id: string): T {
  const d = ctx.docs.get(`${kind}/${id}`);
  if (!d) throw new Error(`Missing planned document ${kind}/${id}`);
  return d.data as T;
}

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
