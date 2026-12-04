# apps/crew-mobile — Driver and conductor app (Flutter)

**Owner:** Mobile Engineer (sonnet). **Status:** not scaffolded yet (Week 4).

Flutter/Dart, Android first. Riverpod, firebase_auth (phone OTP), cloud_firestore, cloud_functions, mobile_scanner, geolocator (+ background location), sqflite.

- Not an npm workspace (no package.json here).
- Mirrors `@bus-it/shared` enums, error codes, QR token format (`BIT1.` / `BIP1.` / `BIM1.`) in Dart; keep in sync.
- Offline: designated device downloads a signed manifest + Ed25519 public keys (`config/qrPublicKeys`), validates QR offline, queues boarding events and GPS points in sqflite, syncs via `boarding-syncOfflineEvents` / `tracking-publishLocations`.
- Driver UI must need no interaction while driving.
- Branding: launcher icon and splash from `docs/brand/bus-it-logo.png`; theme from the `BRAND_THEME` values.
