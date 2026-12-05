/**
 * In-memory fakes for service unit tests (no Firebase, no emulator).
 *  - MemoryStore: Firestore-like Store with buffered transaction writes, the
 *    "all reads before writes" rule, create() clash errors, rollback on throw, idempotency,
 *    and optimistic concurrency: a transaction whose read documents changed before it commits
 *    is retried (like Firestore), so `Promise.all` races are meaningful in unit tests.
 *  - FakeAuthAdmin: records claims / disabled / revocations.
 */
import {
  AppErrorCode,
  Collections,
  isPlatformRole,
  resolvePermissions,
  type AuditLogDoc,
  type BusItClaims,
  type Role,
} from '@bus-it/shared';
import { AppError, toAppError } from '../../src/lib/errors.js';
import { buildAuditEntry } from '../../src/lib/audit.js';
import { canonicalJson, idempotencyDocId, sha256 } from '../../src/lib/idempotency.js';
import type { AuthContext } from '../../src/lib/auth-context.js';
import type { AuthAdmin, AuthUserInfo } from '../../src/lib/auth-admin.js';
import { fixedClock } from '../../src/lib/clock.js';
import {
  GeoValue,
  Instant,
  instant,
  type Filter,
  type IdempotencyParams,
  type OrderBy,
  type Store,
  type Tx,
} from '../../src/lib/store.js';
import type { Deps, ServiceCtx } from '../../src/lib/service-kit.js';

type Row = Record<string, unknown>;

function clone<T>(v: T): T {
  if (v instanceof Instant || v instanceof GeoValue) return v;
  if (v instanceof Date) return new Date(v.getTime()) as unknown as T;
  if (Array.isArray(v)) return v.map(clone) as unknown as T;
  if (v && typeof v === 'object') {
    const out: Row = {};
    for (const [k, val] of Object.entries(v)) out[k] = clone(val);
    return out as T;
  }
  return v;
}

const cmpValue = (v: unknown): unknown => (v instanceof Instant ? v.toMillis() : v);

function getField(row: Row, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Row | undefined)?.[k], row);
}

function matches(row: Row, f: Filter): boolean {
  const actual = cmpValue(getField(row, f.field));
  const expected = cmpValue(f.value);
  switch (f.op) {
    case '==':
      return actual === expected;
    case '!=':
      return actual !== expected;
    case 'in':
      return (expected as unknown[]).includes(actual);
    case 'array-contains':
      return Array.isArray(actual) && actual.includes(expected);
    case '>':
      return (actual as number) > (expected as number);
    case '>=':
      return (actual as number) >= (expected as number);
    case '<':
      return (actual as number) < (expected as number);
    case '<=':
      return (actual as number) <= (expected as number);
  }
}

type Write =
  | { kind: 'create' | 'set'; col: string; id: string; data: Row }
  | { kind: 'update'; col: string; id: string; data: Row }
  | { kind: 'delete'; col: string; id: string };

export class MemoryStore implements Store {
  readonly cols = new Map<string, Map<string, Row>>();
  /** Per-document write counter for optimistic concurrency. */
  private versions = new Map<string, number>();
  private idem = new Map<string, { sha: string; response: unknown }>();
  /** Transactions retried because a read document changed (test observability). */
  retries = 0;
  private auditSeq = 0;
  constructor(private readonly nowFn: () => Date) {}

  private col(name: string): Map<string, Row> {
    let c = this.cols.get(name);
    if (!c) this.cols.set(name, (c = new Map()));
    return c;
  }
  /** Test helper: seed or read documents directly. */
  seed(col: string, id: string, data: object): void {
    this.col(col).set(id, clone(data as Row));
    const key = `${col}/${id}`;
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }
  peek<T = Row>(col: string, id: string): T | null {
    const r = this.col(col).get(id);
    return r ? (clone(r) as T) : null;
  }
  all<T = Row>(col: string): T[] {
    return [...this.col(col).values()].map((r) => clone(r) as T);
  }
  has(col: string, id: string): boolean {
    return this.col(col).has(id);
  }
  audits(): AuditLogDoc[] {
    return this.all<AuditLogDoc>(Collections.AUDIT_LOGS);
  }

  async get<T>(col: string, id: string): Promise<T | null> {
    return this.peek<T>(col, id);
  }
  async query<T>(
    col: string,
    filters: readonly Filter[],
    limit?: number,
    orderBy?: OrderBy,
  ): Promise<T[]> {
    const rows = [...this.col(col).values()].filter((r) => filters.every((f) => matches(r, f)));
    if (orderBy) {
      const dir = orderBy.direction === 'desc' ? -1 : 1;
      rows.sort((a, b) => {
        const x = cmpValue(getField(a, orderBy.field)) as number | string;
        const y = cmpValue(getField(b, orderBy.field)) as number | string;
        return x < y ? -dir : x > y ? dir : 0;
      });
    }
    return rows.slice(0, limit ?? rows.length).map((r) => clone(r) as T);
  }

  private versionOf(col: string, id: string): number {
    return this.versions.get(`${col}/${id}`) ?? 0;
  }

  async findCompleted<T>(p: IdempotencyParams): Promise<T | null> {
    const rec = this.idem.get(idempotencyDocId(p.uid, p.scope, p.key));
    if (!rec) return null;
    if (rec.sha !== sha256(canonicalJson(p.request))) {
      throw new AppError(AppErrorCode.IDEMPOTENCY_KEY_REUSED, 'Idempotency key reused');
    }
    return JSON.parse(JSON.stringify(rec.response)) as T;
  }

  async runTransaction<T>(
    work: (tx: Tx) => Promise<T>,
    opts?: { idempotency?: IdempotencyParams },
  ): Promise<T> {
    const idem = opts?.idempotency;
    const idemKey = idem ? idempotencyDocId(idem.uid, idem.scope, idem.key) : null;
    const sha = idem ? sha256(canonicalJson(idem.request)) : null;
    for (let attempt = 0; ; attempt += 1) {
      if (idemKey) {
        const rec = this.idem.get(idemKey);
        if (rec) {
          if (rec.sha !== sha) {
            throw new AppError(AppErrorCode.IDEMPOTENCY_KEY_REUSED, 'Idempotency key reused');
          }
          return JSON.parse(JSON.stringify(rec.response)) as T;
        }
      }
      const writes: Write[] = [];
      const readSet = new Map<string, number>();
      const noteRead = (col: string, id: string): void => {
        const key = `${col}/${id}`;
        if (!readSet.has(key)) readSet.set(key, this.versionOf(col, id));
      };
      const tx: Tx = {
        get: async <U>(col: string, id: string) => {
          if (writes.length) throw new Error('Firestore rule violated: read after write');
          noteRead(col, id);
          return this.get<U>(col, id);
        },
        query: async <U>(col: string, f: readonly Filter[], limit?: number, orderBy?: OrderBy) => {
          if (writes.length) throw new Error('Firestore rule violated: read after write');
          const rows = await this.query<U>(col, f, limit, orderBy);
          // Record every matching doc (rows are clones, so re-filter by id).
          for (const [id, row] of this.col(col)) {
            if (f.every((x) => matches(row, x))) noteRead(col, id);
          }
          return rows;
        },
        create: (col, id, data) => void writes.push({ kind: 'create', col, id, data: clone(data) }),
        set: (col, id, data) => void writes.push({ kind: 'set', col, id, data: clone(data) }),
        update: (col, id, data) => void writes.push({ kind: 'update', col, id, data: clone(data) }),
        delete: (col, id) => void writes.push({ kind: 'delete', col, id }),
        audit: (actor, input, meta) => {
          const entry = buildAuditEntry(actor, input, {
            correlationId: meta.correlationId,
            appCheckVerified: meta.appCheckVerified,
            at: instant(this.nowFn()),
            id: `audit-${++this.auditSeq}`,
          });
          writes.push({
            kind: 'create',
            col: Collections.AUDIT_LOGS,
            id: entry.id,
            data: clone(entry as unknown as Row),
          });
        },
      };
      const result = await work(tx);
      // Optimistic concurrency: if anything we read changed since, retry like Firestore does.
      // Validation and commit below are synchronous, so no other transaction interleaves.
      const stale = [...readSet].some(([key, v]) => (this.versions.get(key) ?? 0) !== v);
      if (stale) {
        if (attempt >= 5) throw new Error('ABORTED: too much contention');
        this.retries += 1;
        continue;
      }
      // Commit atomically: validate first so a failure applies nothing.
      const staged = new Map<string, Map<string, Row | null>>();
      const view = (col: string, id: string): Row | null | undefined =>
        staged.get(col)?.has(id) ? staged.get(col)?.get(id) : (this.col(col).get(id) ?? null);
      for (const w of writes) {
        const cur = view(w.col, w.id);
        if (w.kind === 'create' && cur) throw new Error(`ALREADY_EXISTS ${w.col}/${w.id}`);
        if (w.kind === 'update' && !cur) throw new Error(`NOT_FOUND ${w.col}/${w.id}`);
        const bucket = staged.get(w.col) ?? new Map<string, Row | null>();
        staged.set(w.col, bucket);
        if (w.kind === 'delete') bucket.set(w.id, null);
        else if (w.kind === 'update') bucket.set(w.id, { ...(cur as Row), ...w.data });
        else bucket.set(w.id, w.data);
      }
      for (const [col, bucket] of staged) {
        for (const [id, row] of bucket) {
          const key = `${col}/${id}`;
          this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
          if (row === null) this.col(col).delete(id);
          else this.col(col).set(id, row);
        }
      }
      if (idemKey && sha) {
        this.idem.set(idemKey, {
          sha,
          response: JSON.parse(JSON.stringify(result ?? null)) as unknown,
        });
      }
      return result;
    }
  }
}

export class FakeAuthAdmin implements AuthAdmin {
  users = new Map<
    string,
    { uid: string; email?: string; phone?: string; roleClaim: string | null; disabled: boolean }
  >();
  claims = new Map<string, BusItClaims>();
  revoked: string[] = [];
  private seq = 0;

  private info(u: { uid: string; roleClaim: string | null; disabled: boolean }): AuthUserInfo {
    return { uid: u.uid, roleClaim: u.roleClaim, disabled: u.disabled };
  }
  async getUserByEmail(email: string) {
    const u = [...this.users.values()].find((x) => x.email === email);
    return u ? this.info(u) : null;
  }
  async getUserByPhone(phone: string) {
    const u = [...this.users.values()].find((x) => x.phone === phone);
    return u ? this.info(u) : null;
  }
  async createUser(p: { email?: string; phoneE164?: string; displayName: string }) {
    const uid = `auth${++this.seq}`;
    this.users.set(uid, {
      uid,
      ...(p.email ? { email: p.email } : {}),
      ...(p.phoneE164 ? { phone: p.phoneE164 } : {}),
      roleClaim: null,
      disabled: false,
    });
    return { uid };
  }
  async setClaims(uid: string, claims: BusItClaims) {
    this.claims.set(uid, claims);
    const u = this.users.get(uid);
    if (u) u.roleClaim = claims.role;
  }
  async revokeRefreshTokens(uid: string) {
    this.revoked.push(uid);
  }
  async setDisabled(uid: string, disabled: boolean) {
    const u = this.users.get(uid);
    if (u) u.disabled = disabled;
  }
  async passwordSetupLink(email: string) {
    return `https://example.test/setup?e=${encodeURIComponent(email)}`;
  }
  /** Test helper: register an existing Auth user. */
  addUser(uid: string, p: { email?: string; phone?: string; roleClaim?: string | null }) {
    this.users.set(uid, {
      uid,
      ...(p.email ? { email: p.email } : {}),
      ...(p.phone ? { phone: p.phone } : {}),
      roleClaim: p.roleClaim ?? null,
      disabled: false,
    });
  }
}

export const silentLog = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silentLog;
  },
};

export interface TestEnv {
  deps: Deps;
  store: MemoryStore;
  auth: FakeAuthAdmin;
}

export const T0 = '2026-03-01T08:00:00.000Z';

export function makeEnv(iso = T0): TestEnv {
  const clock = fixedClock(iso);
  const store = new MemoryStore(() => clock.now());
  const auth = new FakeAuthAdmin();
  let n = 0;
  const deps: Deps = { store, authAdmin: auth, clock, newId: () => `id${++n}` };
  return { deps, store, auth };
}

export function actor(
  role: Role,
  operatorId: string | null,
  uid = `${role.toLowerCase()}-1`,
): ServiceCtx {
  const platform = isPlatformRole(role);
  const auth: AuthContext = {
    uid,
    role,
    operatorId: platform ? null : operatorId,
    permissions: resolvePermissions(role),
    isPlatform: platform,
    mfaVerified: true,
    verifiedPhone: null,
  };
  return {
    actor: auth,
    audit: { correlationId: 'corr-1', appCheckVerified: true, log: silentLog },
  };
}

/** Resolves to the AppErrorCode a promise rejects with (maps InvalidTransitionError like the wrapper). */
export async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return toAppError(e).code;
  }
  return 'NO_ERROR';
}
