# Bus-It — Session State / Handoff

Written 2026-12-04, updated 2026-12-05, so a new session can resume without re-deriving anything.
Read this first, then `docs/CHECKLIST.md` (the itemised ledger) and `TASKS.md`.

## Scope decision (product owner, 2026-12-05)

**No app development for now.** Do not build or extend `apps/*` (web apps or the Flutter crew app)
until the product owner says so. Work is limited to the backend, shared contract, rules, tests,
reviews and docs.

## Where the build stands

All 88 registered callables are implemented (verified 2026-12-05 by matching `CALLABLES` against
the `callable(...)` handlers). Three fail closed with `NOT_IMPLEMENTED`: ticket PDF, report export,
mobile-money parcel payment.

| Area                                 | State                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| Weeks 1–2                            | Complete and verified (45 callables)                                                       |
| Week 3 payments, ticketing, boarding | Backend complete (16 callables + webhook + QR signing)                                     |
| Week 4 tracking + trip operations    | Backend complete (7 callables); Flutter crew app not started                               |
| Week 5 parcels                       | Backend complete (8 callables); label PDF and scan UIs open                                |
| Week 6 reporting, audit, settlements | Backend complete (12 callables); dashboards, k6, deploy open                               |
| Payment review (Opus)                | Done 2026-12-05: `docs/reviews/PAYMENT_REVIEW.md` — 3 Critical, 11 High; fixes not started |

## Running locally (verified 2026-12-04)

Firestore emulator is on **8085** (8080 is held by an unrelated `httpd` on this machine).
`packages/api-client` reads `NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT` (default 8085) instead of
hard-coding 8080. Each app has a gitignored `.env.local` with `NEXT_PUBLIC_USE_EMULATORS=true`
and project `demo-bus-it`.

| Service        | URL                   |
| -------------- | --------------------- |
| operator-web   | http://localhost:3000 |
| agent-web      | http://localhost:3001 |
| customer-web   | http://localhost:3002 |
| platform-admin | http://localhost:3003 |
| Emulator UI    | http://localhost:4000 |
| Firestore      | http://127.0.0.1:8085 |
| Auth           | http://127.0.0.1:9099 |
| Storage        | http://127.0.0.1:9199 |
| Functions      | http://127.0.0.1:5001 |

Start: `npx firebase-tools emulators:start --config firebase.emulators.json --project demo-bus-it
--only auth,firestore,storage,functions` (export `JAVA_HOME` first), then the four `npm run dev:*`
scripts. Four Turbopack dev servers at once can exhaust memory; operator-web needed
`NODE_OPTIONS=--max-old-space-size=4096` after one OOM crash.

## Verified commands (last run this session)

| Command                | Result                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run typecheck`    | pass — 0 errors                                                                                |
| `npm run lint`         | pass — 0 problems                                                                              |
| `npm run format:check` | pass                                                                                           |
| `npm test`             | pass — **375 tests** (functions 248, shared 63, operator-web 20, ui 19, seed 18, api-client 7) |
| `npm run test:rules`   | **pass — 4 files, 2261 tests, 0 failed, 0 unhandled errors** (re-run 2026-12-05)               |

## Rules tests: green

The three `PLATFORM_SUPPORT cannot get and list` failures were caused by subcollection names in
`firestore.rules` (`/events/`) not matching the shared constants (`tripEvents`, `parcelEvents`).
The rules now match `Subcollections`, and `storage.rules` gained `resource == null` on create plus
`allow update, delete: if false` for parcel photos and signatures (the Storage emulator treats an
overwrite as a create). Re-run with:

```sh
export JAVA_HOME="C:/Program Files/Java/jdk-27.0.1.1"
export PATH="$JAVA_HOME/bin:$PATH"
npm run test:rules -w @bus-it/rules-tests
```

The run takes ~2.5 minutes on Firestore port 8086 (kept off 8085 so it can run beside the demo
emulator). Output is buffered until the end, so no progress appears while it runs.

## Environment facts

- **Java 27** at `C:/Program Files/Java/jdk-27.0.1.1` — installed, but **not on PATH** and
  `JAVA_HOME` is unset. Export both per command as above.
- **Python 3.13** on PATH.
- **Firestore emulator port is 8085** (8080 is held by an unrelated `httpd` process).
- Three Firebase configs exist on purpose:
  - `firebase.json` — full project config, Firestore 8085.
  - `firebase.emulators.json` — local emulator run (auth, firestore, storage, functions).
  - `firebase.rules-test.json` — minimal config for rules tests only; avoids the
    `webframeworks` experiment error that the hosting block in `firebase.json` triggers.
- Git identity is configured for this repo (`MrPostilion`, GitHub noreply email). Remote:
  `https://github.com/MrPostilion/bus_it` (private, `main`). Commit and push only when the
  product owner asks.

## Running the stack for a demo

```sh
# emulators (auth 9099, firestore 8085, storage 9199, functions 5001, UI 4000)
export JAVA_HOME="C:/Program Files/Java/jdk-27.0.1.1"; export PATH="$JAVA_HOME/bin:$PATH"
npx firebase-tools emulators:start --config firebase.emulators.json --project demo-bus-it \
  --only auth,firestore,storage,functions

# apps
npm run dev:operator-web    # 3000
npm run dev:agent-web       # 3001
npm run dev:customer-web    # 3002
npm run dev:platform-admin  # 3003
```

Background tasks are killed when a turn is stopped, so restart them after any interruption.

## Remaining Week 3 gaps

- Ticket PDF rendering returns `NOT_IMPLEMENTED` (fails closed rather than returning a dead URL).
- Webhook not exercised end to end against the emulator.
- `trips.seatsAvailable` / `seatsBooked` maintenance is written (`onSeatWritten` +
  `recountTripSeats`) but not verified end to end.

## Background jobs (written, typechecked, unit-tested)

| Export                | File                                            | Trigger                                |
| --------------------- | ----------------------------------------------- | -------------------------------------- |
| `releaseExpiredHolds` | `functions/src/modules/inventory/background.ts` | `onSchedule`, `europe-west1`           |
| `onSeatWritten`       | `functions/src/modules/inventory/background.ts` | Firestore trigger on `trips/*/seats/*` |
| `reconcilePending`    | `functions/src/modules/payments/background.ts`  | `onSchedule`, `europe-west1`           |
| `notifications`       | `functions/src/modules/notifications/index.ts`  | outbox drain on document create        |

All four are re-exported from `functions/src/index.ts`. The outbox drain sends nothing yet: it marks
the event `PROCESSED` with a structured log (`delivered: false`) and a 30-day TTL. The sweeper
expires `PENDING_PAYMENT` bookings as well as seat holds, and emits outbox type
`BOOKING_CANCELLED` with `reason: 'HOLD_EXPIRED'`.

## Week 6 — reporting, audit, notifications and settlements (backend done)

`functions/src/modules/reporting/` implements `getOperatorDashboard`, `getSalesReport`,
`exportReport`, `getPlatformDashboard`, `listTransactions`, `generateSettlement` and
`confirmSettlement`. `audit/` implements `queryAuditLogs` and `createSupportCase`;
`notifications/` adds `registerPushToken` and `retryNotification`; `payments-setCommissionRule`
lives in `payments/service.ts`.

Money is summed as integer ngwee by `sumLedger` (credits add, debits subtract). Settlement ids are
deterministic (`stl_{operatorId}_{from}_{to}`), so a repeat `generateSettlement` is a no-op and a
second `confirmSettlement` keeps the first external reference (`NATURAL` idempotency). Commission
rules are append-only versions: the previous rule gains `supersededBy` and `effectiveTo` instead of
being rewritten. `exportReport` fails closed with `NOT_IMPLEMENTED` without a storage port.

Registry outputs changed from `okResult` to real schemas: `listTransactionsOutput` and
`queryAuditLogsOutput`. 22 tests in `functions/test/reporting.test.ts`.

Still open in Week 6: operator and platform dashboard UIs, the k6 load suites, deployment and
runbook docs, the production Firebase project, and the security review.

## Week 5 — parcels (backend done)

`functions/src/modules/parcels/` implements all eight registered callables: `registerParcel`,
`scanParcel`, `assignToTrip`, `getTripParcelManifest`, `trackParcel` (PUBLIC), `collectParcel`,
`resendCollectionOtp` and `cancelParcel`. Every status change goes through `canParcelTransition`;
the timeline (`parcels/{id}/parcelEvents`) is append-only; the tracking number is unique via
`uniqueKeys`; the label token is a signed `BIP1` token.

Collection needs a 6-digit OTP with a 5-attempt lockout and 72-hour TTL, and writes
`parcelCollections/{parcelId}` with `create()`, so a duplicate collection aborts the transaction.
A failed attempt is committed in its own transaction before the error is thrown, because a throw
inside one transaction would roll the counter back. 23 tests in `functions/test/parcels.test.ts`.

Registry outputs changed to real schemas: `assignParcelToTripOutput`, `parcelManifestOutput`,
`resendCollectionOtpOutput`, `cancelParcelOutput`.

Still open in Week 5: mobile-money parcel payment fails closed with `NOT_IMPLEMENTED`, the label PDF,
the web and mobile scan flows, and SMS OTP delivery (the OTP is stored hashed; nothing is sent).

## Week 4 — tracking and crew operations (backend done)

`tracking` is no longer a stub: `service.ts` + `handlers.ts` implement `tracking-registerDevice`,
`tracking-publishLocations` and `tracking-getFleetOverview`. `trips/service.ts` gained
`startTrip`, `advanceTripStatus`, `completeTrip` and `reportDelay`, all gated on assigned crew or
`trip:manage`.

`advanceTripStatusInput` now allows `DEPARTED`: `TRIP_TRANSITIONS` has no BOARDING → IN_TRANSIT,
so the crew flow is BOARDING → DEPARTED → IN_TRANSIT → ARRIVED.

GPS ingest rejects fixes more than 5 minutes in the future or older than a 24-hour backlog, writes
`tripLocations/{tripId}` plus `tripLocations/{tripId}/history/{deviceId}_{ms}` (30-day `expiresAt`),
and only moves the latest fix forward. `estimateEta` (same file) gives straight-line distance and a
rounded-up ETA from the shared haversine helper. `tracking/gps-provider.ts` holds the `GpsProvider`
port and `createMockGpsProvider()`, which calls `assertNotProduction` and is marked
"MOCK — not for production". 27 unit tests in `functions/test/tracking.test.ts`.

`tracking-getFleetOverview` returns real data: every trackable trip in the tenant with its latest
fix, speed, `recordedAt` and a `stale` flag (>5 min old, or no fix at all), plus `generatedAt`
(FR-TRK-005). The registry output is `fleetOverviewOutput`; platform roles pass `targetOperatorId`.

`packages/ui` now has `LiveMap` (MapLibre 5.24.1, imported on mount only so it is SSR-safe). With no
`tileUrl` it draws a blank canvas plus markers, so dev needs no tile licence; `NEXT_PUBLIC_MAP_TILE_URL`
and `NEXT_PUBLIC_MAP_ATTRIBUTION` switch on a provider. Operator web `/tracking` shows the fleet map
and a vehicle table behind `tracking:fleet.read`; platform admin `/tracking` adds an operator picker
for the audited cross-tenant read. `useFleetOverview` and the Week 4 trip-action hooks live in
`packages/api-client`, and `Week4CallableName` is part of `WebCallableName`.

Still open in Week 4: the Flutter crew app (`apps/crew-mobile` is a README stub — Flutter is not
installed) and a licensed tile provider for the pilot.

Customer web now has `/track/[tripId]`: `useTripLocation` subscribes to `tripLocations/{tripId}` and
the page shows position, speed, distance remaining and the ETA with an "estimate only" disclaimer. A
confirmed booking's receipt links to it.

## UI concept screens (built and partly verified in a browser)

All eight panels of `docs/design/ui-concept-v1.png` are implemented: customer home, search results,
seat selection, digital ticket with QR, live tracking, parcel tracking, operator dashboard and
platform admin dashboard. Shared pieces added to `packages/ui`: `charts.tsx` (hand-rolled SVG
line/bar/donut with `aria-label` and a visually hidden value table), `qr-code.tsx` (`qrcode.react`),
`bottom-nav.tsx`, `BusArt`, `CustomerShell`.

Verified by screenshot in Edge against the emulators: home, `/search` and `/parcels/track`. Two
defects were found and fixed in `apps/customer-web/src/app/search/page.tsx`: the heading fell back
to the raw URL slug ("lusaka to ndola") when the cities callable had not resolved, now title-cased
via a `label()` helper; and the empty state only rendered on `isSuccess`, so a failed search left a
blank page — it now renders whenever the search is not pending and there are no results.

Not yet rendered with data: seat selection, ticket QR, tracking map, operator dashboard and platform
dashboard. They typecheck, build and return 200, but the seed tool still has TODO stubs for
`trips`, `bookings`, `payments`, `parcels` and `gps`, so there is no trip or booking data to display.

## Open product decisions

See `docs/CHECKLIST.md` §13 — data residency, booking fee, cancellation policy, multi-role staff,
mobile money provider, SMS provider, brand SVG/hex, scheduler region, hosting mode, map provider.
