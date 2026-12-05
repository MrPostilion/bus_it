/**
 * Shared plumbing for module services: dependency bundle, call context, unique-key
 * helpers, tenant-owned document loading, and operator state checks.
 */
import {
  AppErrorCode,
  Collections,
  GLOBAL_SCOPE,
  OperatorStatus,
  uniqueKeyId,
  type OperatorDoc,
  type UniqueKeyDoc,
  type UniqueKeyKind,
} from '@bus-it/shared';
import type { AuthContext } from './auth-context.js';
import { AppError } from './errors.js';
import { systemClock, type Clock } from './clock.js';
import { newId } from './ids.js';
import { firebaseAuthAdmin, type AuthAdmin } from './auth-admin.js';
import { firebaseStorage } from './storage.js';
import {
  firestoreStore,
  instant,
  type AuditMeta,
  type Instant,
  type Store,
  type Tx,
} from './store.js';
import type { AuditInput } from './audit.js';
import type { AuthedHandlerContext } from './with-auth.js';

export interface Deps {
  store: Store;
  authAdmin: AuthAdmin;
  clock: Clock;
  newId: () => string;
  /** Object storage for rendered documents (ticket PDFs, parcel labels). Optional in tests. */
  storage?: StoragePort;
}

/** Minimal object-storage port: write bytes, then hand back a short-lived signed URL. */
export interface StoragePort {
  putObject(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  signedUrl(path: string, expiresAtMs: number): Promise<string>;
}

let defaults: Deps | undefined;
/** Production dependencies (lazy so importing handlers never touches firebase-admin). */
export function defaultDeps(): Deps {
  defaults ??= {
    store: firestoreStore(),
    authAdmin: firebaseAuthAdmin(),
    clock: systemClock,
    newId,
    storage: firebaseStorage(),
  };
  return defaults;
}

/** What a service needs to know about the caller and request. */
export interface ServiceCtx {
  actor: AuthContext;
  audit: AuditMeta;
}

/** Builds the service context from a callable's handler context. */
export const toServiceCtx = (ctx: AuthedHandlerContext): ServiceCtx => ({
  actor: ctx.auth,
  audit: { correlationId: ctx.correlationId, appCheckVerified: ctx.appCheckVerified, log: ctx.log },
});

export const nowOf = (deps: Deps): Instant => instant(deps.clock.now());

/** Writes an audit entry for the actor; crossTenant flag comes from tenant resolution. */
export function audit(tx: Tx, ctx: ServiceCtx, input: AuditInput): void {
  tx.audit(ctx.actor, input, ctx.audit);
}

// ------------------------------------------------------------------ unique keys

export interface UniqueSpec {
  kind: UniqueKeyKind;
  scope: string;
  value: string;
  ownerCollection: string;
  ownerId: string;
  operatorId: string | null;
  /** App error thrown when the key is already taken. */
  conflict: AppErrorCode;
  label: string;
}

export const uniqueScope = (operatorId: string | null): string => operatorId ?? GLOBAL_SCOPE;

/** Reads the keys; throws the spec's conflict code if any is held by another owner. */
export async function assertUniquesFree(
  tx: Tx,
  specs: readonly UniqueSpec[],
  ignoreOwnerId?: string,
): Promise<void> {
  for (const s of specs) {
    const existing = await tx.get<UniqueKeyDoc>(
      Collections.UNIQUE_KEYS,
      uniqueKeyId(s.kind, s.scope, s.value),
    );
    if (existing && existing.ownerId !== ignoreOwnerId) {
      throw new AppError(s.conflict, `${s.label} already in use`);
    }
  }
}

/** Writes the key docs (call after all reads). Uses create(): a clash aborts the transaction. */
export function createUniques(tx: Tx, now: Instant, specs: readonly UniqueSpec[]): void {
  for (const s of specs) {
    const doc: UniqueKeyDoc = {
      kind: s.kind,
      scope: s.scope,
      value: s.value,
      ownerCollection: s.ownerCollection,
      ownerId: s.ownerId,
      operatorId: s.operatorId,
      createdAt: now,
    };
    tx.create(
      Collections.UNIQUE_KEYS,
      uniqueKeyId(s.kind, s.scope, s.value),
      doc as unknown as Record<string, unknown>,
    );
  }
}

export function releaseUniques(
  tx: Tx,
  specs: readonly Pick<UniqueSpec, 'kind' | 'scope' | 'value'>[],
): void {
  for (const s of specs) tx.delete(Collections.UNIQUE_KEYS, uniqueKeyId(s.kind, s.scope, s.value));
}

// ------------------------------------------------------------------ tenant-owned docs

export const notFound = (what = 'Resource'): AppError =>
  new AppError(AppErrorCode.NOT_FOUND, `${what} not found`);

/**
 * Loads a tenant-owned document and returns NOT_FOUND when it is missing OR belongs to
 * another operator than the resolved tenant (no existence oracle).
 */
export async function getTenantDoc<T extends { operatorId: string }>(
  tx: Reader2,
  collection: string,
  id: string,
  operatorId: string,
  what: string,
): Promise<T> {
  const doc = await tx.get<T>(collection, id);
  if (!doc || doc.operatorId !== operatorId) throw notFound(what);
  return doc;
}
type Reader2 = Pick<Tx, 'get'>;

export async function loadOperator(tx: Reader2, operatorId: string): Promise<OperatorDoc> {
  const op = await tx.get<OperatorDoc>(Collections.OPERATORS, operatorId);
  if (!op) throw notFound('Operator');
  return op;
}

/** Tenant data may only be mutated while the operator is ACTIVE. */
export function assertOperatorActive(op: OperatorDoc): void {
  if (op.status !== OperatorStatus.ACTIVE) {
    throw new AppError(AppErrorCode.OPERATOR_NOT_ACTIVE, 'Operator is not active');
  }
}

export const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x) => b.includes(x));
