/**
 * Inventory background jobs (docs/API_SPECIFICATION.md "Background (Week 2)").
 *
 * `releaseExpiredHolds` is a safety net, never the correctness mechanism: the hold transaction
 * already treats an expired HELD seat as available (docs/adr/0003). It frees seats, expires the
 * hold record and expires PENDING_PAYMENT bookings whose hold has lapsed.
 *
 * `onSeatWritten` maintains the denormalised `trips.seatsAvailable` / `trips.seatsBooked`
 * counters so trip search and list pages do not have to read every seat document.
 */
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  BookingStatus,
  Collections,
  SeatHoldStatus,
  SeatStatus,
  Subcollections,
  assertTransition,
  BOOKING_TRANSITIONS,
  SEAT_HOLD_TRANSITIONS,
  type BookingDoc,
  type SeatHoldDoc,
  type TripDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import { SCHEDULER_REGION } from '../../lib/config.js';
import { createLogger } from '../../lib/logger.js';
import { firestoreStore, instant, type Store } from '../../lib/store.js';
import { tripSeatsPath } from '../../lib/paths.js';
import { writeOutbox } from '../../lib/outbox.js';

const log = createLogger({ job: 'inventory-background' });

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Holds processed per sweep. Keeps each run small and cheap. */
const SWEEP_BATCH = 200;

export interface SweepResult {
  holdsExpired: number;
  seatsReleased: number;
  bookingsExpired: number;
}

/**
 * Expires ACTIVE holds whose `expiresAt` has passed. Pure over an injected store so it is
 * unit-tested without the emulator.
 */
export async function sweepExpiredHolds(
  store: Store,
  now: ReturnType<typeof instant>,
): Promise<SweepResult> {
  const nowMs = now.toMillis();
  const stale = await store.query<SeatHoldDoc>(
    Collections.SEAT_HOLDS,
    [
      { field: 'status', op: '==', value: SeatHoldStatus.ACTIVE },
      { field: 'expiresAt', op: '<=', value: now },
    ],
    SWEEP_BATCH,
  );

  let holdsExpired = 0;
  let seatsReleased = 0;
  let bookingsExpired = 0;

  for (const hold of stale) {
    const outcome = await store.runTransaction(async (tx) => {
      const current = await tx.get<SeatHoldDoc>(Collections.SEAT_HOLDS, hold.id);
      if (!current || current.status !== SeatHoldStatus.ACTIVE) return null;
      if (current.expiresAt.toMillis() > nowMs) return null;

      // All reads first: Firestore requires every read before the first write.
      const path = tripSeatsPath(current.tripId);
      const heldSeats: TripSeatDoc[] = [];
      for (const label of current.seatLabels) {
        const seat = await tx.get<TripSeatDoc>(path, label);
        if (seat && seat.status === SeatStatus.HELD && seat.holdId === current.id) {
          heldSeats.push(seat);
        }
      }
      const booking = current.bookingId
        ? await tx.get<BookingDoc>(Collections.BOOKINGS, current.bookingId)
        : null;
      const expireBooking = booking?.status === BookingStatus.PENDING_PAYMENT;

      assertTransition('seatHold', SEAT_HOLD_TRANSITIONS, current.status, SeatHoldStatus.EXPIRED);
      tx.update(Collections.SEAT_HOLDS, current.id, {
        status: SeatHoldStatus.EXPIRED,
        releasedAt: now,
        updatedAt: now,
      });

      for (const seat of heldSeats) {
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

      if (booking && expireBooking) {
        assertTransition('booking', BOOKING_TRANSITIONS, booking.status, BookingStatus.EXPIRED);
        tx.update(Collections.BOOKINGS, booking.id, {
          status: BookingStatus.EXPIRED,
          expiredAt: now,
          updatedAt: now,
          updatedBy: 'system',
        });
        writeOutbox(tx, now, `ob_${booking.id}_expired`, {
          type: 'BOOKING_CANCELLED',
          operatorId: booking.operatorId,
          aggregateType: 'booking',
          aggregateId: booking.id,
          payload: {
            bookingId: booking.id,
            bookingReference: booking.bookingReference,
            reason: 'HOLD_EXPIRED',
          },
          correlationId: `sweeper_${current.id}`,
        });
      }
      return { released: heldSeats.length, expiredBooking: expireBooking };
    });

    if (outcome) {
      holdsExpired += 1;
      seatsReleased += outcome.released;
      if (outcome.expiredBooking) bookingsExpired += 1;
    }
  }

  return { holdsExpired, seatsReleased, bookingsExpired };
}

/** Every minute in europe-west1 (no Cloud Scheduler in africa-south1). */
export const releaseExpiredHolds = onSchedule(
  {
    schedule: 'every 1 minutes',
    region: SCHEDULER_REGION,
    timeZone: 'Africa/Lusaka',
    memory: '256MiB',
    timeoutSeconds: 120,
    maxInstances: 1,
  },
  async () => {
    const store = firestoreStore();
    const result = await sweepExpiredHolds(store, instant(new Date()));
    if (result.holdsExpired > 0 || result.bookingsExpired > 0) {
      log.info('releaseExpiredHolds', { ...result });
    }
  },
);

/** Recounts a trip's seats and writes the denormalised counters. */
export async function recountTripSeats(store: Store, tripId: string): Promise<void> {
  const seats = await store.query<TripSeatDoc>(tripSeatsPath(tripId), [], 1000);
  const total = seats.length;
  const booked = seats.filter((s) => s.status === SeatStatus.BOOKED).length;
  const held = seats.filter((s) => s.status === SeatStatus.HELD).length;
  await store.runTransaction(async (tx) => {
    const trip = await tx.get<TripDoc>(Collections.TRIPS, tripId);
    if (!trip) return;
    if (trip.seatsAvailable === total - booked - held && trip.seatsBooked === booked) {
      return;
    }
    tx.update(Collections.TRIPS, tripId, {
      seatsAvailable: total - booked - held,
      seatsBooked: booked,
      updatedAt: instant(new Date()),
    });
  });
}

/** Firestore trigger on any seat write; keeps the trip counters accurate. */
export const onSeatWritten = onDocumentWritten(
  {
    document: `${Collections.TRIPS}/{tripId}/${Subcollections.TRIP_SEATS}/{seatLabel}`,
    memory: '256MiB',
    timeoutSeconds: 60,
  },
  async (event) => {
    const tripId = event.params.tripId;
    if (!tripId) return;
    await recountTripSeats(firestoreStore(), tripId);
  },
);

/** Exported for tests: the seat document shape the trigger reads. */
export type { TripSeatDoc };
export const seatDocOf = (d: unknown): Record<string, unknown> => asDoc(d);
