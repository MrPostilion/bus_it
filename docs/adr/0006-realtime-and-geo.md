# ADR 0006: Real-time via onSnapshot; geohash for geo

**Status:** Accepted

## Decision

- **Seat maps:** clients subscribe to `trips/{tripId}/seats` with `onSnapshot` (public read for public trips). No PII in seat docs.
- **Live bus location:** crew app sends batches to `tracking-publishLocations` (callable; validates crew assignment, trip status, timestamp sanity, speed plausibility). The function appends `tripLocations/{tripId}/history/{deviceId}_{recordedAtMs}` (idempotent id, so offline re-uploads dedupe) and updates the latest doc `tripLocations/{tripId}` only if the new fix is newer. Customers subscribe to the latest doc only.
- Intervals (crew app): moving 15–30 s, stationary 60 s, upload batch every 30 s or when ≥ 4 points; offline points buffered in sqflite and uploaded later with `buffered: true`.
- **Geo:** GeoPoint + geohash (precision 9) on stations, cities and location fixes. Proximity = geohash prefix range query + haversine post-filter (`packages/shared/src/geo.ts`). ETA/distance remaining = along-route stop distances + current speed (shown as "estimate"). Stale warning when `recordedAt` is older than 120 s.
- GPS provider interface (`tracking/providers`) so Traccar/hardware can push later via an `onRequest` endpoint.

## Consequences

- ~1 function call per bus per 30 s (~86k/day for 30 concurrent buses): within pilot budget. A later optimisation is direct client writes guarded by rules.
- History grows quickly: TTL (`expiresAt`, default 90 days) caps it.
