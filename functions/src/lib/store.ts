/**
 * Persistence ports for services. Services depend on `Store` / `Tx` (not on firebase-admin)
 * so they are unit-testable with an in-memory fake. `firestoreStore()` is the production
 * adapter. Transaction rule enforced by Firestore (and by the fake): all reads before writes.
 *
 * Time and geo values are written as `Instant` / `GeoValue`; the Firestore adapter converts
 * them to Timestamp / GeoPoint. Instants always come from the injected Clock (UTC).
 */
import type { GeoPointLike, TimestampLike } from '@bus-it/shared';
import { db, GeoPoint, Timestamp, type Transaction } from './firebase.js';
import { writeAudit, type AuditActor, type AuditInput } from './audit.js';
import { findCompletedIdempotent, runIdempotentTransaction } from './idempotency.js';
import type { Logger } from './logger.js';

export class Instant implements TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  constructor(private readonly ms: number) {
    this.seconds = Math.floor(ms / 1000);
    this.nanoseconds = (ms % 1000) * 1_000_000;
  }
  toMillis(): number {
    return this.ms;
  }
  toDate(): Date {
    return new Date(this.ms);
  }
}
export const instant = (d: Date): Instant => new Instant(d.getTime());

export class GeoValue implements GeoPointLike {
  constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {}
}
export const geoValue = (p: { lat: number; lng: number }): GeoValue => new GeoValue(p.lat, p.lng);

export type DocData = Record<string, unknown>;

export interface Filter {
  field: string;
  op: '==' | '!=' | 'in' | 'array-contains' | '>' | '>=' | '<' | '<=';
  value: unknown;
}

/** Optional single-field ordering for `query` (needs a composite index with the filters). */
export interface OrderBy {
  field: string;
  direction?: 'asc' | 'desc';
}

export interface AuditMeta {
  correlationId: string;
  appCheckVerified: boolean;
  log: Logger;
}

export interface Reader {
  get<T>(collection: string, id: string): Promise<T | null>;
  query<T>(
    collection: string,
    filters: readonly Filter[],
    limit?: number,
    orderBy?: OrderBy,
  ): Promise<T[]>;
}

export interface Tx extends Reader {
  /** Fails (ALREADY_EXISTS) if the document exists. */
  create(collection: string, id: string, data: DocData): void;
  set(collection: string, id: string, data: DocData): void;
  /** Top-level field patch; fails if the document does not exist. */
  update(collection: string, id: string, patch: DocData): void;
  /** Only used for uniqueKeys re-pointing; audited/financial docs are never deleted. */
  delete(collection: string, id: string): void;
  /** Appends an auditLogs entry that commits atomically with the transaction. */
  audit(actor: AuditActor, input: AuditInput, meta: AuditMeta): void;
}

export interface IdempotencyParams {
  uid: string;
  scope: string;
  key: string;
  request: unknown;
}

export interface Store extends Reader {
  /** Stored response of a completed idempotent call (null if none); see findCompletedIdempotent. */
  findCompleted<T>(params: IdempotencyParams): Promise<T | null>;
  runTransaction<T>(
    work: (tx: Tx) => Promise<T>,
    opts?: { idempotency?: IdempotencyParams },
  ): Promise<T>;
}

// --------------------------------------------------------------------- Firestore adapter

function isPlain(v: object): boolean {
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Converts Instant/GeoValue to Timestamp/GeoPoint, deeply. */
export function toFirestoreValue(v: unknown): unknown {
  if (v instanceof Instant) return Timestamp.fromMillis(v.toMillis());
  if (v instanceof GeoValue) return new GeoPoint(v.latitude, v.longitude);
  if (Array.isArray(v)) return v.map(toFirestoreValue);
  if (v && typeof v === 'object' && isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = toFirestoreValue(val);
    return out;
  }
  return v;
}
const toData = (d: DocData): DocData => toFirestoreValue(d) as DocData;

function buildQuery(
  collection: string,
  filters: readonly Filter[],
  limit?: number,
  orderBy?: OrderBy,
) {
  let q: FirebaseFirestore.Query = db().collection(collection);
  for (const f of filters) q = q.where(f.field, f.op, toFirestoreValue(f.value));
  if (orderBy) q = q.orderBy(orderBy.field, orderBy.direction ?? 'asc');
  if (limit) q = q.limit(limit);
  return q;
}

class FirestoreTx implements Tx {
  constructor(private readonly raw: Transaction) {}
  async get<T>(collection: string, id: string): Promise<T | null> {
    const snap = await this.raw.get(db().collection(collection).doc(id));
    return snap.exists ? (snap.data() as T) : null;
  }
  async query<T>(
    collection: string,
    filters: readonly Filter[],
    limit?: number,
    orderBy?: OrderBy,
  ): Promise<T[]> {
    const snap = await this.raw.get(buildQuery(collection, filters, limit, orderBy));
    return snap.docs.map((d) => d.data() as T);
  }
  create(collection: string, id: string, data: DocData): void {
    this.raw.create(db().collection(collection).doc(id), toData(data));
  }
  set(collection: string, id: string, data: DocData): void {
    this.raw.set(db().collection(collection).doc(id), toData(data));
  }
  update(collection: string, id: string, patch: DocData): void {
    this.raw.update(db().collection(collection).doc(id), toData(patch));
  }
  delete(collection: string, id: string): void {
    this.raw.delete(db().collection(collection).doc(id));
  }
  audit(actor: AuditActor, input: AuditInput, meta: AuditMeta): void {
    void writeAudit(actor, input, meta, this.raw);
  }
}

export function firestoreStore(): Store {
  return {
    async get<T>(collection: string, id: string): Promise<T | null> {
      const snap = await db().collection(collection).doc(id).get();
      return snap.exists ? (snap.data() as T) : null;
    },
    async query<T>(
      collection: string,
      filters: readonly Filter[],
      limit?: number,
      orderBy?: OrderBy,
    ): Promise<T[]> {
      const snap = await buildQuery(collection, filters, limit, orderBy).get();
      return snap.docs.map((d) => d.data() as T);
    },
    findCompleted<T>(params: IdempotencyParams): Promise<T | null> {
      return findCompletedIdempotent<T>(params);
    },
    runTransaction<T>(
      work: (tx: Tx) => Promise<T>,
      opts?: { idempotency?: IdempotencyParams },
    ): Promise<T> {
      if (opts?.idempotency) {
        return runIdempotentTransaction(opts.idempotency, (raw) => work(new FirestoreTx(raw)));
      }
      return db().runTransaction((raw) => work(new FirestoreTx(raw)));
    },
  };
}
