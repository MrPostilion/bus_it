/**
 * Generators for later weeks. Marked TODO stubs: the Week 2-6 document types exist in
 * `types/documents.ts` but the callable contracts are still DRAFT (API_SPECIFICATION.md), so
 * generating trips/bookings/payments/parcels/GPS now would bake in assumptions. Each stub
 * documents what it must write so the owner of that week can fill it in.
 *
 * Target volumes (brief section 26): 30 trips, 100 bookings, 50 parcels, simulated GPS,
 * successful and failed payments.
 */
import type { SeedContext } from '../support.js';

/**
 * TODO (Week 2): 30 trips over the next 7 days across the 10 routes, from `RouteDoc`
 * snapshots: `trips/{id}` (stops with scheduledArrivalAt/DepartureAt, fares snapshot,
 * searchKeys `{from}__{to}__{serviceDate}` per bookable pair via `lusakaDateKey`, crewUids,
 * isPublic), `trips/{id}/seats/{label}` from `SeatLayoutDoc.cells` (AVAILABLE), mark layouts
 * `inUse: true`, and bump `scheduleLocks` versions for the bus and crew of each trip.
 */
export function generateTrips(_ctx: SeedContext): void {
  /* intentionally empty: see TODO */
}

/**
 * TODO (Week 2/3): 100 bookings (online + counter) with `seatHolds` (CONVERTED), seats
 * BOOKED, tickets (ISSUED/BOARDED, signed QR tokens need the dev signing key: generate
 * with the Backend's QR helper, never a real key), `bookingRef`/`ticketNo` unique keys.
 */
export function generateBookings(_ctx: SeedContext): void {
  /* intentionally empty: see TODO */
}

/**
 * TODO (Week 3): payments in every state (SUCCESSFUL, FAILED, EXPIRED, REFUND_PENDING,
 * REFUNDED), `isMock: true`, `paymentWebhooks`, `ledgerEntries` per
 * docs/adr/0007-money-and-ledger.md using `calculateCommission`, refunds, cashier shifts.
 * All provider = MOCK or CASH_COUNTER. Never simulate a production payment.
 */
export function generatePayments(_ctx: SeedContext): void {
  /* intentionally empty: see TODO */
}

/**
 * TODO (Week 5): 50 parcels across statuses with `parcels/{id}/events`, `parcelTrk` unique
 * keys, OTP docs (hash only, with a dummy pepper) for READY_FOR_COLLECTION parcels, and a
 * few `parcelCollections`.
 */
export function generateParcels(_ctx: SeedContext): void {
  /* intentionally empty: see TODO */
}

/**
 * TODO (Week 4): simulated GPS for IN_TRANSIT trips: `tripLocations/{tripId}` (latest) and
 * `tripLocations/{tripId}/history/{deviceId}_{recordedAtMs}` points along the route polyline
 * (geohash via `encodeGeohash`, `expiresAt = recordedAt + 90 d`), plus `devices`.
 */
export function generateGps(_ctx: SeedContext): void {
  /* intentionally empty: see TODO */
}
