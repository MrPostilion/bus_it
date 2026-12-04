/**
 * Schedule-conflict prevention (docs/adr/0019).
 *
 * Every change that assigns a bus or a crew member to a trip runs in a transaction that
 * first reads and then writes `scheduleLocks/{BUS|CREW}__{resourceId}` (version++), which
 * serialises all scheduling for that resource, and then rejects overlaps of
 * `[departureAt, arrivalEta + turnaround]` against non-cancelled trips of the same resource.
 *
 * Reads must all happen before the first write, so the caller reads the locks, collects the
 * busy windows, and only then calls `writeScheduleLocks`. Bulk creation collects the windows
 * once for the whole date range and checks each date in memory.
 */
import {
  AppErrorCode,
  Collections,
  TripStatus,
  type ScheduleLockDoc,
  type TripDoc,
} from '@bus-it/shared';
import { AppError } from '../../lib/errors.js';
import { scheduleLockId, type ScheduleResourceType } from '../../lib/paths.js';
import { instant, type Instant, type Tx } from '../../lib/store.js';

/** Minutes a bus/crew member needs between two trips (ADR 0019). */
export const TURNAROUND_MINUTES = 60;
const MINUTE_MS = 60_000;
/** Look-back window for trips that may still be running when the new one starts. */
const OVERLAP_LOOKBACK_MS = 48 * 60 * MINUTE_MS;

export interface ScheduleResource {
  type: ScheduleResourceType;
  id: string;
}

export const busResource = (busId: string): ScheduleResource => ({ type: 'BUS', id: busId });
export const crewResource = (uid: string): ScheduleResource => ({ type: 'CREW', id: uid });

/** Drops null/duplicate resources so a bus that is also the driver is locked once. */
export function uniqueResources(resources: readonly ScheduleResource[]): ScheduleResource[] {
  const seen = new Set<string>();
  const out: ScheduleResource[] = [];
  for (const r of resources) {
    const key = scheduleLockId(r.type, r.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export type LockSnapshot = Map<string, ScheduleLockDoc | null>;

/** Reads the lock docs (call before any write in the transaction). */
export async function readScheduleLocks(
  tx: Tx,
  resources: readonly ScheduleResource[],
): Promise<LockSnapshot> {
  const snapshot: LockSnapshot = new Map();
  for (const r of uniqueResources(resources)) {
    const id = scheduleLockId(r.type, r.id);
    snapshot.set(id, await tx.get<ScheduleLockDoc>(Collections.SCHEDULE_LOCKS, id));
  }
  return snapshot;
}

/** Writes the lock docs with version+1 (call after all reads). */
export function writeScheduleLocks(
  tx: Tx,
  now: Instant,
  operatorId: string,
  resources: readonly ScheduleResource[],
  snapshot: LockSnapshot,
): void {
  for (const r of uniqueResources(resources)) {
    const id = scheduleLockId(r.type, r.id);
    const existing = snapshot.get(id) ?? null;
    const doc: ScheduleLockDoc = {
      resourceType: r.type,
      resourceId: r.id,
      operatorId,
      version: (existing?.version ?? 0) + 1,
      updatedAt: now,
    };
    if (existing)
      tx.update(Collections.SCHEDULE_LOCKS, id, doc as unknown as Record<string, unknown>);
    else tx.create(Collections.SCHEDULE_LOCKS, id, doc as unknown as Record<string, unknown>);
  }
}

/** A resource's occupied window: [departureAt, arrivalEta + turnaround]. */
export interface BusyWindow {
  tripId: string;
  startMs: number;
  endMs: number;
}

const NON_BLOCKING: readonly string[] = [TripStatus.CANCELLED, TripStatus.COMPLETED];

const windowOf = (
  t: Pick<TripDoc, 'id' | 'departureAt' | 'arrivalEta' | 'status'>,
): BusyWindow => ({
  tripId: t.id,
  startMs: t.departureAt.toMillis(),
  endMs: t.arrivalEta.toMillis() + TURNAROUND_MINUTES * MINUTE_MS,
});

/** True when [startMs, endMs + turnaround) intersects the busy window. */
export function overlapsWindow(busy: BusyWindow, startMs: number, endMs: number): boolean {
  const newEnd = endMs + TURNAROUND_MINUTES * MINUTE_MS;
  return busy.startMs < newEnd && startMs < busy.endMs;
}

export interface CollectOptions {
  resources: readonly ScheduleResource[];
  /** Query range (epoch ms) that must cover every window the caller will test. */
  fromMs: number;
  toMs: number;
  excludeTripId?: string;
}

/**
 * Reads the non-cancelled trips of each resource that could overlap the range.
 * Returns a map keyed by `scheduleLockId(type, id)`.
 */
export async function collectBusyWindows(
  tx: Tx,
  opts: CollectOptions,
): Promise<Map<string, BusyWindow[]>> {
  const from = instant(new Date(opts.fromMs - OVERLAP_LOOKBACK_MS));
  const until = instant(new Date(opts.toMs));
  const out = new Map<string, BusyWindow[]>();

  for (const resource of uniqueResources(opts.resources)) {
    const filters =
      resource.type === 'BUS'
        ? [
            { field: 'busId', op: '==' as const, value: resource.id },
            { field: 'departureAt', op: '>=' as const, value: from },
            { field: 'departureAt', op: '<' as const, value: until },
          ]
        : [
            { field: 'crewUids', op: 'array-contains' as const, value: resource.id },
            { field: 'departureAt', op: '>=' as const, value: from },
            { field: 'departureAt', op: '<' as const, value: until },
          ];
    const found = await tx.query<TripDoc>(Collections.TRIPS, filters);
    out.set(
      scheduleLockId(resource.type, resource.id),
      found
        .filter((t) => !NON_BLOCKING.includes(t.status) && t.id !== opts.excludeTripId)
        .map(windowOf),
    );
  }
  return out;
}

/** First busy window that clashes with the new trip, or null. Pure. */
export function findConflict(
  windows: readonly BusyWindow[],
  startMs: number,
  endMs: number,
): BusyWindow | null {
  return windows.find((w) => overlapsWindow(w, startMs, endMs)) ?? null;
}

export interface OverlapCheck extends Omit<CollectOptions, 'fromMs' | 'toMs'> {
  startMs: number;
  endMs: number;
  /** Trips created earlier in the same transaction (bulk create). */
  extra?: readonly Pick<TripDoc, 'id' | 'departureAt' | 'arrivalEta' | 'status'>[];
}

/**
 * Rejects an overlapping assignment. Throws BUS_SCHEDULE_CONFLICT / CREW_SCHEDULE_CONFLICT
 * with `meta.conflictingTripId` (never PII).
 */
export async function assertNoScheduleOverlap(tx: Tx, check: OverlapCheck): Promise<void> {
  const resources = uniqueResources(check.resources);
  if (resources.length === 0) return;
  const busy = await collectBusyWindows(tx, {
    resources,
    fromMs: check.startMs,
    toMs: check.endMs,
    ...(check.excludeTripId ? { excludeTripId: check.excludeTripId } : {}),
  });
  const extra = (check.extra ?? [])
    .filter((t) => !NON_BLOCKING.includes(t.status) && t.id !== check.excludeTripId)
    .map(windowOf);

  for (const resource of resources) {
    const windows = [...(busy.get(scheduleLockId(resource.type, resource.id)) ?? []), ...extra];
    const clash = findConflict(windows, check.startMs, check.endMs);
    if (clash) {
      throw new AppError(
        resource.type === 'BUS'
          ? AppErrorCode.BUS_SCHEDULE_CONFLICT
          : AppErrorCode.CREW_SCHEDULE_CONFLICT,
        resource.type === 'BUS'
          ? 'Bus is already assigned to an overlapping trip'
          : 'Crew member is already assigned to an overlapping trip',
        { resourceType: resource.type, resourceId: resource.id, conflictingTripId: clash.tripId },
      );
    }
  }
}
