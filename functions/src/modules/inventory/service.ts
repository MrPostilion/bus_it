/**
 * Inventory module service: seat holds and manual seat blocking.
 *
 * `trips/{tripId}/seats/{seatLabel}` is the authoritative inventory (docs/adr/0003). Every
 * seat mutation happens inside a Firestore transaction that reads the trip, the hold and all
 * requested seat docs first. Inside the transaction an expired HELD seat counts as AVAILABLE,
 * so correctness never depends on the sweeper. Holds are all-or-nothing.
 */
import type { blockSeatsInput, releaseHoldInput } from '@bus-it/shared';
import {
  AppErrorCode,
  assertTransition,
  Collections,
  multiplyMinor,
  Permission,
  SalesChannel,
  SEAT_HOLD_MAX_TOTAL_MINUTES,
  SEAT_HOLD_MINUTES,
  SEAT_HOLD_TRANSITIONS,
  SeatHoldStatus,
  SeatStatus,
  type HoldSeatsInput,
  type HoldSeatsOutput,
  type OperatorDoc,
  type SeatHoldDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { tripSeatsPath } from '../../lib/paths.js';
import {
  assertOperatorActive,
  audit,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  type Deps,
  type ServiceCtx,
} from '../../lib/service-kit.js';
import { instant, type Instant, type Tx } from '../../lib/store.js';
import { assertBookable, assertJourney, fareFor, toIso } from '../trips/service.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Max simultaneous ACTIVE holds per user (brief §8). */
export const MAX_ACTIVE_HOLDS_PER_USER = 2;
/** Hold records are kept 30 days for support, then TTL-deleted. */
const HOLD_TTL_DAYS = 30;

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Parsed callable inputs (defaults applied) for the schemas without an exported type alias. */
type BlockSeatsInput = z.infer<typeof blockSeatsInput>;
type ReleaseHoldInput = z.infer<typeof releaseHoldInput>;

/** A seat is available iff AVAILABLE, or HELD with an expiry at/before `nowMs`. */
export function isSeatAvailable(seat: TripSeatDoc, nowMs: number): boolean {
  if (seat.status === SeatStatus.AVAILABLE) return true;
  return (
    seat.status === SeatStatus.HELD &&
    seat.holdExpiresAt !== null &&
    seat.holdExpiresAt.toMillis() <= nowMs
  );
}

/** Reads every requested seat doc; a missing seat doc means the trip has no such seat. */
export async function loadSeats(
  tx: Tx,
  tripId: string,
  seatLabels: readonly string[],
): Promise<Map<string, TripSeatDoc>> {
  const path = tripSeatsPath(tripId);
  const seats = new Map<string, TripSeatDoc>();
  for (const label of seatLabels) {
    const seat = await tx.get<TripSeatDoc>(path, label);
    if (!seat) {
      throw new AppError(AppErrorCode.SEAT_UNAVAILABLE, 'Seat does not exist on this trip', {
        seats: [label],
      });
    }
    seats.set(label, seat);
  }
  return seats;
}

/** All-or-nothing availability check; lists every unavailable seat in `meta.seats`. */
export function assertAllAvailable(
  seats: ReadonlyMap<string, TripSeatDoc>,
  seatLabels: readonly string[],
  nowMs: number,
): void {
  const unavailable = seatLabels.filter((label) => {
    const seat = seats.get(label);
    return !seat || !isSeatAvailable(seat, nowMs);
  });
  if (unavailable.length > 0) {
    throw new AppError(AppErrorCode.SEAT_UNAVAILABLE, 'One or more seats are not available', {
      seats: unavailable,
    });
  }
}

/** Marks the seats HELD for a hold (call after all reads). */
export function applyHoldToSeats(
  tx: Tx,
  tripId: string,
  seats: ReadonlyMap<string, TripSeatDoc>,
  seatLabels: readonly string[],
  holdId: string,
  expiresAt: Instant,
  now: Instant,
): void {
  const path = tripSeatsPath(tripId);
  for (const label of seatLabels) {
    const seat = seats.get(label);
    if (!seat) continue;
    tx.update(path, label, {
      status: SeatStatus.HELD,
      holdId,
      holdExpiresAt: expiresAt,
      bookingId: null,
      ticketId: null,
      version: seat.version + 1,
      updatedAt: now,
    });
  }
}

/** Frees seats held by `holdId` (call after all reads). */
export function releaseSeatsOfHold(
  tx: Tx,
  tripId: string,
  seats: readonly TripSeatDoc[],
  holdId: string,
  now: Instant,
): void {
  const path = tripSeatsPath(tripId);
  for (const seat of seats) {
    if (seat.status !== SeatStatus.HELD || seat.holdId !== holdId) continue;
    tx.update(path, seat.seatLabel, {
      status: SeatStatus.AVAILABLE,
      holdId: null,
      holdExpiresAt: null,
      bookingId: null,
      ticketId: null,
      version: seat.version + 1,
      updatedAt: now,
    });
  }
}

/** Channel implied by the caller's permissions: online customers vs counter agents. */
export function channelOf(ctx: ServiceCtx): SalesChannel {
  return ctx.actor.permissions.has(Permission.BOOKING_CREATE_ONLINE)
    ? SalesChannel.ONLINE
    : SalesChannel.COUNTER;
}

/** Loads a trip by id for a caller with no tenant claim (customer), asserting the operator. */
export async function loadBookableTrip(
  tx: Tx,
  tripId: string,
): Promise<{ trip: TripDoc; operator: OperatorDoc }> {
  const trip = await tx.get<TripDoc>(Collections.TRIPS, tripId);
  if (!trip) throw notFound('Trip');
  const operator = await loadOperator(tx, trip.operatorId);
  assertOperatorActive(operator);
  return { trip, operator };
}

// ---------------------------------------------------------------- inventory-holdSeats

export async function holdSeats(
  deps: Deps,
  ctx: ServiceCtx,
  input: HoldSeatsInput,
): Promise<HoldSeatsOutput> {
  const { actor } = ctx;
  const holdId = deps.newId();
  const channel = channelOf(ctx);

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const { trip, operator } = await loadBookableTrip(tx, input.tripId);
      assertBookable(trip, now, {
        channel,
        counterCloseMinutes: operator.settings.counterBookingCloseMinutes,
      });
      assertJourney(trip, input.boardingStopId, input.alightingStopId);
      const fareMinorPerSeat = fareFor(trip, input.boardingStopId, input.alightingStopId);

      const activeHolds = await tx.query<SeatHoldDoc>(Collections.SEAT_HOLDS, [
        { field: 'holderUid', op: '==', value: actor.uid },
        { field: 'status', op: '==', value: SeatHoldStatus.ACTIVE },
      ]);
      const live = activeHolds.filter((h) => h.expiresAt.toMillis() > now.toMillis());
      if (live.length >= MAX_ACTIVE_HOLDS_PER_USER) {
        throw new AppError(
          AppErrorCode.HOLD_LIMIT_EXCEEDED,
          `At most ${MAX_ACTIVE_HOLDS_PER_USER} active seat holds are allowed`,
          { activeHolds: live.length },
        );
      }

      const seats = await loadSeats(tx, trip.id, input.seatLabels);
      assertAllAvailable(seats, input.seatLabels, now.toMillis());

      const expiresAt = instant(new Date(now.toMillis() + SEAT_HOLD_MINUTES * MINUTE_MS));
      const maxExpiresAt = instant(
        new Date(now.toMillis() + SEAT_HOLD_MAX_TOTAL_MINUTES * MINUTE_MS),
      );
      const hold: SeatHoldDoc = {
        id: holdId,
        operatorId: trip.operatorId,
        tripId: trip.id,
        holderUid: actor.uid,
        channel,
        seatLabels: [...input.seatLabels],
        boardingStopId: input.boardingStopId,
        alightingStopId: input.alightingStopId,
        status: SeatHoldStatus.ACTIVE,
        createdAt: now,
        expiresAt,
        maxExpiresAt,
        extended: false,
        bookingId: null,
        releasedAt: null,
        releaseReason: null,
        ttlAt: instant(new Date(now.toMillis() + HOLD_TTL_DAYS * DAY_MS)),
      };

      tx.create(Collections.SEAT_HOLDS, holdId, asDoc(hold));
      applyHoldToSeats(tx, trip.id, seats, input.seatLabels, holdId, expiresAt, now);

      return {
        holdId,
        expiresAt: toIso(expiresAt),
        seatLabels: [...input.seatLabels],
        fareMinorPerSeat,
        subtotalMinor: multiplyMinor(fareMinorPerSeat, input.seatLabels.length),
      };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'inventory-holdSeats',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- inventory-releaseHold

export async function releaseHold(
  deps: Deps,
  ctx: ServiceCtx,
  input: ReleaseHoldInput,
): Promise<{ ok: true }> {
  const { actor } = ctx;

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const hold = await tx.get<SeatHoldDoc>(Collections.SEAT_HOLDS, input.holdId);
    if (!hold) throw notFound('Seat hold');
    const isOwner = hold.holderUid === actor.uid;
    const isSameOperatorStaff = actor.operatorId !== null && actor.operatorId === hold.operatorId;
    if (!isOwner && !isSameOperatorStaff) throw notFound('Seat hold');
    if (hold.status !== SeatHoldStatus.ACTIVE) return { ok: true as const };

    assertTransition('seatHold', SEAT_HOLD_TRANSITIONS, hold.status, SeatHoldStatus.RELEASED);
    const seats = await tx.query<TripSeatDoc>(tripSeatsPath(hold.tripId), []);

    tx.update(Collections.SEAT_HOLDS, hold.id, {
      status: SeatHoldStatus.RELEASED,
      releasedAt: now,
      releaseReason: 'USER',
    });
    releaseSeatsOfHold(tx, hold.tripId, seats, hold.id, now);
    return { ok: true as const };
  });
}

// ---------------------------------------------------------------- inventory-blockSeats

export async function blockSeats(
  deps: Deps,
  ctx: ServiceCtx,
  input: BlockSeatsInput,
): Promise<{ ok: true }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const trip = await getTenantDoc<TripDoc>(
      tx,
      Collections.TRIPS,
      input.tripId,
      scope.operatorId,
      'Trip',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const seats = await loadSeats(tx, trip.id, input.seatLabels);

    const blocked: string[] = [];
    const unblocked: string[] = [];
    const rejected: string[] = [];
    for (const label of input.seatLabels) {
      const seat = seats.get(label);
      if (!seat) {
        rejected.push(label);
        continue;
      }
      if (input.blocked) {
        if (isSeatAvailable(seat, now.toMillis())) blocked.push(label);
        else rejected.push(label);
      } else if (seat.status === SeatStatus.BLOCKED) {
        unblocked.push(label);
      } else {
        rejected.push(label);
      }
    }
    if (rejected.length > 0) {
      throw new AppError(
        AppErrorCode.SEAT_UNAVAILABLE,
        input.blocked
          ? 'Only available seats can be blocked'
          : 'Only blocked seats can be unblocked',
        { seats: rejected },
      );
    }

    const path = tripSeatsPath(trip.id);
    for (const label of input.blocked ? blocked : unblocked) {
      const seat = seats.get(label);
      if (!seat) continue;
      tx.update(path, label, {
        status: input.blocked ? SeatStatus.BLOCKED : SeatStatus.AVAILABLE,
        holdId: null,
        holdExpiresAt: null,
        bookingId: null,
        ticketId: null,
        blockedReason: input.blocked ? input.reason : null,
        version: seat.version + 1,
        updatedAt: now,
      });
    }
    audit(tx, ctx, {
      action: 'inventory.blockSeats',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      after: { blocked: input.blocked, seatLabels: input.blocked ? blocked : unblocked },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}
