# ADR 0003: Firestore as authoritative seat inventory

**Status:** Accepted

## Context

Brief §8: concurrency-safe seat reservation, 10-minute holds, no double booking, the database is authoritative, counter and online sales share one engine. No Redis.

## Decision

- Inventory lives in `trips/{tripId}/seats/{seatLabel}` documents (`status` AVAILABLE | HELD | BOOKED | BLOCKED, `holdId`, `holdExpiresAt`, `bookingId`, `ticketId`, `version`). Seat docs are created when a trip is published, from the bus's (immutable) seat layout.
- All seat state changes happen in Firestore transactions (Admin SDK, pessimistic locking on read docs) that read every requested seat doc and the trip doc first. A seat is available iff `status == AVAILABLE` or (`status == HELD` and `holdExpiresAt <= now`). All-or-nothing: if any requested seat is unavailable the whole hold fails with `SEAT_UNAVAILABLE` and lists the seats.
- A hold creates `seatHolds/{holdId}` (holder uid, seats, stops, `expiresAt = now + 10 min`, `maxExpiresAt = now + 15 min`). Initiating a payment may extend the hold once to `now + 5 min`, never past `maxExpiresAt`.
- Booking confirmation (payment verified or counter cash) converts HELD→BOOKED only where `seat.holdId == booking.holdId`; if any seat was lost after expiry, the booking becomes `PAYMENT_EXCEPTION` and goes to refund/rebook.
- Scheduled `inventory-releaseExpiredHolds` (every minute) resets expired holds for tidy seat maps; correctness never depends on it.
- Limits: max 6 seats per hold, max 2 active holds per user; counter sales use the same service function (`reserveSeatsTx`).
- `trips.seatsAvailable` is an approximate counter maintained by a seat-write trigger, used only for display/search.

## Consequences

- Firestore's per-document write throughput (~1 sustained write/s per doc) is not a constraint: contention is per seat, and the trip doc is only read in hold transactions.
- Transactions retry automatically on contention (up to 5 attempts); concurrent buyers of the same seat get exactly one success (tested with the emulator in the concurrency suite).
- Seat docs contain no PII so public seat maps can be read directly with `onSnapshot`.
