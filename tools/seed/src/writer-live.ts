/**
 * Live dev writer (`--live`). Only imported by the CLI after `assertLiveDevTarget` passed.
 *
 * - Create-only: every document is written with BulkWriter `create()`. A document that already
 *   exists (ALREADY_EXISTS) is SKIPPED, never overwritten, so real data and earlier seed runs are
 *   untouched and a rerun is a no-op.
 * - Only reference data and trips (see LIVE_ROOTS). Auth users, `users`, `operatorEmployees`,
 *   `pushTokens` and any other person data are refused by `assertLivePlanSafe`.
 * - Credentials: Application Default Credentials only (Admin SDK default). Key files are not read
 *   and credentials are never logged.
 */
import { applicationDefault, deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { Collections, UniqueKeyKind } from '@bus-it/shared';
import { toFirestore } from './firestore-convert.js';
import { assertLiveDevTarget, type LiveTarget } from './safety.js';
import type { SeedContext } from './support.js';
import { PERSON_KINDS } from './validate-trips.js';

/** Top-level collections live mode may write to. */
export const LIVE_ROOTS: readonly string[] = [
  Collections.CITIES,
  Collections.STATIONS,
  Collections.OPERATORS,
  Collections.COMMISSION_RULES,
  Collections.CONFIG,
  Collections.SEAT_LAYOUTS,
  Collections.BUSES,
  Collections.ROUTES,
  Collections.TRIPS,
  Collections.UNIQUE_KEYS,
  Collections.SCHEDULE_LOCKS,
];

/** Throws unless the plan contains only live-safe reference data and trips. */
export function assertLivePlanSafe(plan: SeedContext): void {
  if (!plan.live) throw new Error('Refusing: plan was not built in live mode.');
  if (plan.authUsers.length > 0) throw new Error('Refusing: live plan contains Auth users.');
  for (const d of plan.docs.values()) {
    const root = d.path.split('/')[0] as string;
    if (!LIVE_ROOTS.includes(root) || PERSON_KINDS.includes(root) || PERSON_KINDS.includes(d.kind))
      throw new Error(`Refusing: ${d.path} is not allowed in live mode.`);
    if (root === Collections.UNIQUE_KEYS && d.data.kind === UniqueKeyKind.EMPLOYEE_NUMBER)
      throw new Error(`Refusing: ${d.path} is person-related.`);
    if (root === Collections.SCHEDULE_LOCKS && d.data.resourceType === 'CREW')
      throw new Error(`Refusing: ${d.path} is a crew lock.`);
  }
}

/** Minimal surface of Firestore used here (lets tests inject a fake). */
export interface LiveDb {
  doc(path: string): unknown;
  bulkWriter(): {
    create(ref: unknown, data: Record<string, unknown>): Promise<unknown>;
    onWriteError(fn: (e: { code: number; failedAttempts: number }) => boolean): void;
    close(): Promise<void>;
  };
}

export interface KindCounts {
  created: number;
  skipped: number;
  failed: number;
}
export interface LiveResult {
  created: number;
  skipped: number;
  failed: number;
  byKind: Record<string, KindCounts>;
  failures: string[];
}

const ALREADY_EXISTS = 6;
const MAX_ATTEMPTS = 3;

export async function writeLiveDocs(plan: SeedContext, db: LiveDb): Promise<LiveResult> {
  assertLivePlanSafe(plan);
  const result: LiveResult = { created: 0, skipped: 0, failed: 0, byKind: {}, failures: [] };
  const writer = db.bulkWriter();
  // Never retry ALREADY_EXISTS (it is the "skip" signal); retry transient errors a few times.
  writer.onWriteError((e) => e.code !== ALREADY_EXISTS && e.failedAttempts < MAX_ATTEMPTS);

  const pending: Promise<void>[] = [];
  for (const d of plan.docs.values()) {
    const counts = (result.byKind[d.kind] ??= { created: 0, skipped: 0, failed: 0 });
    pending.push(
      writer.create(db.doc(d.path), toFirestore(d.data) as Record<string, unknown>).then(
        () => {
          counts.created++;
          result.created++;
        },
        (e: unknown) => {
          if ((e as { code?: number }).code === ALREADY_EXISTS) {
            counts.skipped++;
            result.skipped++;
          } else {
            counts.failed++;
            result.failed++;
            // Path and error code only: never document contents.
            if (result.failures.length < 20)
              result.failures.push(
                `${d.path}: code ${(e as { code?: unknown }).code ?? 'unknown'}`,
              );
          }
        },
      ),
    );
  }
  await writer.close();
  await Promise.all(pending);
  return result;
}

/** Initialises the Admin SDK with ADC for the allow-listed project and writes the plan. */
export async function writeLive(plan: SeedContext, target: LiveTarget): Promise<LiveResult> {
  // Defence in depth: re-run the guard against the real environment at the moment of writing.
  assertLiveDevTarget(process.env, { project: target.projectId, confirm: target.projectId });
  const app =
    getApps()[0] ??
    initializeApp({ projectId: target.projectId, credential: applicationDefault() });
  try {
    return await writeLiveDocs(plan, getFirestore(app) as unknown as LiveDb);
  } finally {
    await deleteApp(app);
  }
}
