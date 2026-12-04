# ADR 0017: Offline boarding — one designated device, signed manifest

**Status:** Accepted

## Decision

- Online scanning (`boarding-validateScan`) is the default: verify signature and kid → ticket exists → trip matches → ticket/payment status → boarding stop (mismatch = AMBER) → transaction ISSUED→BOARDED + `boardingEvents` doc. A concurrent duplicate scan loses the transaction and gets RED ALREADY_BOARDED.
- **One offline device per trip:** `boarding-designateOfflineDevice` sets `trips.offlineScanner` transactionally (conductor assigned to the trip, registered device). Replacing it needs `replaceExisting` and is audited.
- `boarding-downloadOfflineManifest` (designated device only, trip SCHEDULED/BOARDING) returns the manifest (ticket id, number, seat, passenger name, stops, status), current public keys and a `BIM1` signature over its canonical hash; `manifestVersion` increments per download. The device stores it in sqflite and verifies the signature.
- Offline validation on device: verify QR signature with cached keys → ticket in manifest → not already boarded locally → stop check. Each scan is stored with a per-device monotonic `deviceSeq`.
- `boarding-syncOfflineEvents` (≤ 200 events per call) applies events in `deviceSeq` order; id `{deviceId}_{deviceSeq}` makes re-sync idempotent. A GREEN offline event for a ticket that the server shows as BOARDED by another scan, or CANCELLED/REFUNDED after manifest download, is stored with `syncConflict: true` + `conflictReason` and surfaced on the manifest view. All offline results are marked `mode: OFFLINE`.

## Consequences

- Tickets sold after the manifest download are unknown offline (AMBER: manual verification), so the app re-downloads whenever connectivity returns before departure.
