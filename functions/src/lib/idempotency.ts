/**
 * Idempotency for KEY-idempotent callables (docs/adr/0009). The record is claimed and
 * completed inside the SAME Firestore transaction as the business write, so a retry
 * either sees COMPLETED (and gets the stored response) or re-runs the whole transaction.
 *
 *   same key + same request  -> stored response
 *   same key + other request -> IDEMPOTENCY_KEY_REUSED
 * Records expire after 24 h (Firestore TTL on expiresAt).
 */
import { createHash } from 'node:crypto';
import {
  AppErrorCode,
  Collections,
  IdempotencyStatus,
  type IdempotencyKeyDoc,
} from '@bus-it/shared';
import { AppError } from './errors.js';
import { db, Timestamp, type Transaction } from './firebase.js';

export const IDEMPOTENCY_TTL_HOURS = 24;

/** Canonical JSON (sorted keys) so logically equal requests hash equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** TTL deletion is lazy, so an expired record must be treated as absent on read. */
export const isExpired = (rec: Pick<IdempotencyKeyDoc, 'expiresAt'>, nowMs = Date.now()): boolean =>
  rec.expiresAt.toMillis() <= nowMs;

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export function idempotencyDocId(uid: string, scope: string, key: string): string {
  return sha256(`${uid}|${scope}|${key}`);
}

/**
 * Runs `work` in a transaction guarded by an idempotency record.
 * `work` must perform all its reads before calling tx writes (Firestore rule); this helper
 * reads the idempotency doc first.
 */
export async function runIdempotentTransaction<T>(
  params: { uid: string; scope: string; key: string; request: unknown },
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const ref = db()
    .collection(Collections.IDEMPOTENCY_KEYS)
    .doc(idempotencyDocId(params.uid, params.scope, params.key));
  const requestSha256 = sha256(canonicalJson(params.request));

  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const live = snap.exists && !isExpired(snap.data() as IdempotencyKeyDoc);
    if (live) {
      const rec = snap.data() as IdempotencyKeyDoc;
      if (rec.requestSha256 !== requestSha256) {
        throw new AppError(
          AppErrorCode.IDEMPOTENCY_KEY_REUSED,
          'Idempotency key reused with a different request',
        );
      }
      if (rec.status === IdempotencyStatus.COMPLETED) return rec.response as T;
    }
    const response = await work(tx);
    const now = Timestamp.now();
    const doc: IdempotencyKeyDoc = {
      scope: params.scope,
      uid: params.uid,
      requestSha256,
      status: IdempotencyStatus.COMPLETED,
      response: JSON.parse(JSON.stringify(response ?? null)) as unknown,
      errorCode: null,
      createdAt: now,
      completedAt: now,
      expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_HOURS * 3_600_000),
    };
    tx.set(ref, doc);
    return response;
  });
}

/**
 * Read-only replay check for flows that do Auth side effects BEFORE their transaction:
 * returns the stored response of a COMPLETED record (so the pre-checks that the first run
 * invalidated, e.g. "user already has a role", are skipped on a retry), null if none.
 */
export async function findCompletedIdempotent<T>(params: {
  uid: string;
  scope: string;
  key: string;
  request: unknown;
}): Promise<T | null> {
  const snap = await db()
    .collection(Collections.IDEMPOTENCY_KEYS)
    .doc(idempotencyDocId(params.uid, params.scope, params.key))
    .get();
  if (!snap.exists) return null;
  const rec = snap.data() as IdempotencyKeyDoc;
  if (isExpired(rec)) return null;
  if (rec.requestSha256 !== sha256(canonicalJson(params.request))) {
    throw new AppError(
      AppErrorCode.IDEMPOTENCY_KEY_REUSED,
      'Idempotency key reused with a different request',
    );
  }
  return rec.status === IdempotencyStatus.COMPLETED ? (rec.response as T) : null;
}
