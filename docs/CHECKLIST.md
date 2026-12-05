# Bus-It — Delivery Checklist (Week 0–2)

Status ledger for the Firebase MVP 1 build. Every ticked item below was verified by running a command in
this repository, not inferred from an agent's report. Commands and their exact results are in
[§9 Verification run](#9-verification-run).

Legend: `[x]` done and verified · `[~]` written but not executed here (blocked) · `[ ]` not started.

Last verified: 2026-12-04, repo `C:/Users/Ayanda/OneDrive/VScode/Bus-It`, branch `main`, **0 commits**
(git identity not configured).

---

## 1. Environment and tooling

| Item                                       | Status | Evidence                                                                |
| ------------------------------------------ | ------ | ----------------------------------------------------------------------- |
| Node 22+                                   | `[x]`  | `node v26.14.0`, `npm 11.21.3`; `.nvmrc` pins 22                        |
| Git repository                             | `[x]`  | `git init -b main`; `.gitattributes` added for LF                       |
| Git identity for commits                   | `[ ]`  | `user.name`/`user.email` unset — **blocks all commits**                 |
| Java JDK 11+ (Firestore/Storage emulators) | `[ ]`  | `java` not on PATH — blocks rules + integration tests                   |
| Flutter SDK (crew app, Week 4)             | `[ ]`  | `flutter` not on PATH                                                   |
| Firebase CLI                               | `[~]`  | not installed globally; used via `npx firebase-tools`                   |
| Firebase project                           | `[ ]`  | placeholder `bus-it-dev` in `.firebaserc`; no real project linked       |
| npm workspaces install                     | `[x]`  | `node_modules` present, 268 entries, `.bin` has `tsc`/`vitest`/`eslint` |

---

## 2. Repository skeleton

- `[x]` Root `package.json` — workspaces `packages/*`, `functions`, `apps/*`, `tools/*`, `tests/*`
- `[x]` `tsconfig.base.json`, `.editorconfig`, `.gitignore`, `.prettierrc.json`, `.prettierignore`, `eslint.config.mjs`
- `[x]` `firebase.json` — functions, firestore, storage, hosting targets, emulator ports
- `[x]` `.firebaserc` — `bus-it-dev`
- `[x]` `firestore.indexes.json` — 91 composite indexes, 97 field overrides
- `[x]` `firestore.rules` (388 lines), `storage.rules` (163 lines)
- `[x]` `apps/` folders with ownership READMEs for all five apps
- `[x]` 287 files staged in the working tree, none committed

---

## 3. Architecture and documentation

- `[x]` `docs/MASTER_PROMPT.md` — product brief preserved as source of truth
- `[x]` `docs/ARCHITECTURE.md` — context, components, module map, booking→payment→ticket→boarding flow,
  tracking, parcels, offline boarding, Firebase mapping, Go/Postgres extraction path, limitations
- `[x]` `docs/architecture.svg` — diagram
- `[x]` `docs/REQUIREMENTS.md` — FR/NFR IDs traceable to the brief and AC-1…AC-15
- `[x]` `docs/DATABASE_SCHEMA.md` — every collection/subcollection, ids, access, indexes, uniqueness,
  immutability, retention, `schemaVersion`, route `stationIds`
- `[x]` `docs/API_SPECIFICATION.md` — every callable and HTTP endpoint, access, schemas, errors, idempotency
- `[x]` `docs/SECURITY.md` (96 KB) — STRIDE threat model, ASVS L2 / API Top 10 mapping, tenant isolation,
  auth model, secrets inventory, QR key rotation, webhook replay, rate limiting, PII, PCI scope,
  logging, backup/recovery, dependency scanning, incident response, per-milestone checklist
- `[x]` `docs/DATA_OPERATIONS.md` — index rationale, hot-spot analysis, TTL, retention, backups,
  migrations, seeding
- `[x]` `docs/ROADMAP.md` — six milestones, dependency graph, critical path, external blockers
- `[x]` `docs/adr/` — 19 accepted ADRs (0001–0019) plus `README.md`
- `[x]` `CLAUDE.md` — stack, layout, commands, 14 non-negotiable rules, conventions, branding,
  agent role→model matrix
- `[x]` `AGENTS.md` — same instructions for this harness
- `[x]` `TASKS.md` — 252 tasks, 14 ticked, 238 open
- `[x]` `docs/CHECKLIST.md` — this file

### ADR index

| ADR  | Decision                                           |
| ---- | -------------------------------------------------- |
| 0001 | Firebase platform replaces Go/Postgres/Redis       |
| 0002 | Functions modular monolith, region `africa-south1` |
| 0003 | Firestore per-seat inventory                       |
| 0004 | Server-only writes                                 |
| 0005 | Auth claims and tenancy                            |
| 0006 | Realtime and geo (no PostGIS)                      |
| 0007 | Integer ngwee money, append-only ledger            |
| 0008 | Ed25519 QR tokens with `kid` rotation              |
| 0009 | Payment provider interface + mock guard            |
| 0010 | Frontends (Next.js apps, Flutter crew)             |
| 0011 | Shared contract package                            |
| 0012 | Emulator Suite replaces Docker Compose             |
| 0013 | Cloud Logging + correlationId                      |
| 0014 | Uniqueness keys in transactions                    |
| 0015 | Outbox for side effects                            |
| 0016 | esbuild bundling of functions                      |
| 0017 | Offline boarding                                   |
| 0018 | Branding and configurable app name                 |
| 0019 | Schedule locks                                     |

---

## 4. Shared contract — `packages/shared` (27 source files)

- `[x]` Enums: trip, seat, payment, ticket, parcel, booking statuses; roles; permissions
- `[x]` `roles.ts` — `ROLE_PERMISSIONS` map, platform vs operator roles, override support
- `[x]` `collections.ts` — `Collections` / `Subcollections`; `TRIP_EVENTS='tripEvents'`,
  `PARCEL_EVENTS='parcelEvents'` (collision fixed)
- `[x]` `types/documents.ts` — document interfaces for every collection, `Audited.schemaVersion`
- `[x]` `schemas/*` — `z.strictObject` input/output schemas for all 88 callables
- `[x]` `callables.ts` — registry of **88 callables**, **26 tagged `week: 1`**, each with access,
  schemas, idempotency and `audited`
- `[x]` `state-machines.ts` — `assertTransition` tables
- `[x]` `parcels.ts` — transition table + `canTransition`
- `[x]` `money.ts` — integer ngwee helpers, no float maths
- `[x]` `time.ts` — `formatLusaka`, `lusakaDateKey`
- `[x]` `geo.ts` — GeoPoint + geohash helpers
- `[x]` `qr.ts` — opaque payload, `kid`, no PII
- `[x]` `errors.ts` — `AppErrorCode` enum
- `[x]` `brand.ts` — `BRAND`, `BRAND_THEME`, `BRAND_COLOURS_ARE_OFFICIAL = false`
- `[x]` Builds to `dist/` via `tsc -p tsconfig.build.json`
- `[x]` **63 unit tests pass** (money, parcels, transitions, permissions, schemas)

---

## 5. Backend — `functions/` (46 source files, 16 modules)

- `[x]` `lib/firebase.ts` — admin init, emulator wiring
- `[x]` `lib/with-auth.ts` — `callable(name, handler)` wrapper: claims → `AuthContext`, permission check,
  tenant scope, correlationId, error mapping
- `[x]` `lib/auth-context.ts` — `{uid, role, operatorId, permissions}`
- `[x]` `lib/audit.ts` — `writeAudit(..., tx)` in-transaction
- `[x]` `lib/idempotency.ts` — `runIdempotentTransaction`, 24 h `expiresAt`
- `[x]` `lib/logger.ts` — structured `ctx.log`, `redact`
- `[x]` `lib/errors.ts`, `lib/ids.ts`, `lib/clock.ts`, `lib/config.ts`, `lib/runtime.ts` (mock guard)
- `[x]` `lib/outbox.ts` — `expiresAt` set on PROCESSED
- `[x]` **26 Week 1 callables implemented**, one handler each, exported from `src/index.ts`
- `[x]` esbuild bundle → `functions/dist/index.js` (914.9 kb)
- `[x]` **96 unit tests pass** — seat layout validation/generation, uniqueness keys, role-assignment
  rules, tenant scoping, operator transitions, last-admin guard, self-change block
- `[x]` Bootstrap script for the first `PLATFORM_SUPER_ADMIN` in `functions/scripts/`, documented in
  `functions/README.md` (no open endpoint)
- `[~]` Emulator integration tests written under `functions/test/integration/`, excluded from `npm test`,
  **not executed** (no Java)
- `[~]` Bootstrap script **not executed** (needs a real project or emulator)

### Week 1 callables by module

| Module    | Callables                                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| auth      | `auth-getMyProfile`, `auth-updateMyProfile`, `auth-createPlatformUser`, `auth-deactivatePlatformUser`                       |
| operators | `operators-apply`, `operators-create`, `operators-approve`, `operators-suspend`, `operators-reactivate`, `operators-update` |
| employees | `employees-invite`, `employees-update`, `employees-deactivate`, `employees-reactivate`, `employees-setPermissions`          |
| routes    | `routes-createCity`, `routes-createStation`, `routes-updateStation`, `routes-create`, `routes-update`, `routes-setStatus`   |
| fleet     | `fleet-createSeatLayout`, `fleet-updateSeatLayout`, `fleet-createBus`, `fleet-updateBus`, `fleet-setBusStatus`              |

---

## 6. Security

- `[x]` `firestore.rules` — default deny, 29 `match` blocks, no `allow write` on server-owned collections
- `[x]` Tenant reads gated on `request.auth.token.operatorId == resource.data.operatorId`
- `[x]` Public reads limited to published trips, seat availability, stations, cities, operator public
  profile, latest `tripLocations` doc
- `[x]` Customers read only their own bookings and tickets
- `[x]` `storage.rules` — deny by default; operator logos public-read with size/type limits; parcel photos
  and signatures tenant-scoped; ticket PDFs owner-only
- `[x]` `tests/rules/` workspace `@bus-it/rules-tests` — **91 tests written**
  (34 access, 18 tenant isolation, 11 write denial, 28 storage)
- `[x]` Rules tests type-check (`tsc --noEmit` clean)
- `[~]` Rules tests **not executed** — `firebase emulators:exec` needs Java 11+
- `[ ]` App Check enforcement in production
- `[ ]` Rate-limit counters wired to callables

---

## 7. Database

- `[x]` 91 composite indexes covering all six weeks of planned queries
- `[x]` 97 `fieldOverrides` excluding large/unqueried fields (seat grids, webhook payloads, GPS history)
- `[x]` `tools/seed` workspace `@bus-it/seed` — 256 records + 40 Auth users, deterministic ids
- `[x]` Seed refuses to run unless `FIRESTORE_EMULATOR_HOST` is set and the project id is a demo id
- `[x]` `--dry-run` validates every doc against shared types without an emulator
- `[x]` **18 seed tests pass**; dry run: 256 records, 40 logins, all valid
- `[x]` Dataset: 10 Zambian cities + stations, 3 fictional operators, staff for every role,
  15 buses in 5 layouts, 10 routes with ngwee fares, matching `uniqueKeys` and `scheduleLocks`
- `[~]` Seed **not written to a live emulator** (no Java)
- `[ ]` PACRA check of the three fictional operator names
- `[ ]` Later-week generators (trips, bookings, payments, parcels, GPS) — TODO stubs only

---

## 8. Frontend

### `packages/ui` — `@bus-it/ui` (16 components)

- `[x]` Tailwind preset from `brand.ts` tokens, navy/green scales, semantic colours
- `[x]` App shell (sidebar + header with Bus-It logo), data table, dialog, toaster, skeleton, states,
  status badges, page header, form controls, form helpers (RHF + Zod resolver)
- `[x]` WCAG AA contrast tests — **13 tests pass**
- `[x]` `'use client'` on every hook-using component (fixed in `form.tsx` this session)

### `packages/api-client` — `@bus-it/api-client` (10 files)

- `[x]` Firebase web init, env-driven config, emulator connection when `NEXT_PUBLIC_USE_EMULATORS=true`
- `[x]` Typed callable wrappers validated with shared Zod schemas before send and after receive
- `[x]` `ApiError` mapping to user-facing messages
- `[x]` TanStack Query hooks for Week 1 callables and direct Firestore reads
- `[x]` Auth provider exposing user, role, operatorId, MFA state from ID token claims
- `[x]` **5 tests pass**

### `apps/platform-admin` (9 pages)

- `[x]` Email/password sign-in, TOTP MFA enrolment and challenge, role guard
- `[x]` Dashboard shell, operators list/filter/detail/register/approve/activate/suspend with confirms
- `[x]` Cities and stations management, employees oversight, audit log viewer
- `[x]` `next build` succeeds (14 routes)
- `[x]` Playwright smoke spec + config
- `[x]` `.env.example`, brand logo + 192/512 icons in `public/brand/`

### `apps/operator-web` (15 pages)

- `[x]` Sign-in with MFA, operator-role guard, operator profile
- `[x]` Employees invite/role/activate/deactivate
- `[x]` Fleet list/create/edit/status + visual seat layout editor (2×2, 2×3, custom; aisle, driver,
  door, emergency exit; live capacity)
- `[x]` Routes with ordered stops, boarding stations, duration, distance, Kwacha→ngwee fares
- `[x]` Stations picker, Africa/Lusaka display
- `[x]` `next build` succeeds (14 routes)
- `[x]` Playwright smoke spec + config
- `[x]` `.env.example`, brand logo + icons in `public/brand/`

### Not started

- `[ ]` `apps/customer-web` (Week 3), `[ ]` `apps/agent-web` (Week 3), `[ ]` `apps/crew-mobile` (Week 4)

---

## 8b. Week 2 — booking engine

### Backend — 19 callables (45 handlers total: 26 Week 1 + 19 Week 2)

- `[x]` `trips`: `createTrip`, `bulkCreateTrips`, `updateTrip`, `assignResources`, `publishTrip`,
  `cancelTrip`, `searchTrips`
- `[x]` `inventory`: `holdSeats`, `releaseHold`, `blockSeats`
- `[x]` `bookings`: `createBooking`, `createCounterBooking`, `getBooking`, `lookupBooking`,
  `listBookings`, `cancelBooking`
- `[x]` `payments` (cashier slice): `openShift`, `closeShift`, `reconcileShift`
- `[x]` `functions/src/lib/paths.ts` — subcollection paths, no string literals at call sites
- `[x]` `functions/src/lib/outbox.ts` — `writeOutbox` inside the business transaction
- `[x]` `functions/src/modules/trips/schedule.ts` — schedule locks, 60-min turnaround, overlap rejection
- `[x]` Seat inventory authoritative in `trips/{tripId}/seats/{seatLabel}`; expired HELD counts as
  available inside the transaction
- `[x]` All-or-nothing holds, 6 seats max, 2 live holds per user, 10 min hold / 15 min cap
- `[x]` Publish materialises seats idempotently; re-publish does not duplicate
- `[x]` Counter cash sale requires an OPEN shift; updates shift counters and ledger in one transaction
- `[x]` Uniqueness: booking reference, ticket number, one open shift per agent
- `[x]` **72 new tests** (inventory 17, trips 27, bookings 17, payments 11); functions total 168

### Shared contract additions (additive only)

- `[x]` `SEAT_HOLD_TRANSITIONS` + `canSeatHoldTransition`
- `[x]` `CASHIER_SHIFT_TRANSITIONS` + `canCashierShiftTransition`

### Frontend

- `[x]` `packages/ui`: `seat-map` (keyboard-navigable, icon + text, never colour-only), `countdown`,
  `money-input` (Kwacha↔ngwee, no float maths), `stat-card`, `booking-receipt` (printable)
- `[x]` `packages/api-client`: Week 2 callable wrappers, TanStack Query hooks, `useTripSeats`
  (`onSnapshot`), `useTrips`, `useCashierShifts`, `useAgentOpenShift`, `useBooking`, phone OTP
- `[x]` `apps/operator-web`: `/trips` (filters, publish, cancel), `/trips/new`, `/trips/bulk` (≤31 dates,
  created vs conflicts), `/trips/[id]` (schedule, resources, publish, cancel), `/trips/[id]/seats`
  (block/unblock with reason), `/shifts` (open/close/reconcile, variance)
- `[x]` `apps/agent-web` (new, port 3001): sign-in + MFA, role guard, trip search, realtime seat map,
  counter booking with hard shift guard, booking lookup, printable receipt
- `[x]` `apps/customer-web` (new PWA, port 3002): manifest, offline shell, search + filters, seat map
  with hold countdown, phone OTP, passenger details, `bookings-createBooking`, lookup by reference
- `[x]` All four web apps `next build` successfully
- `[~]` Playwright smoke specs written, not executed (needs running apps + emulators)

### Known gaps

- `[ ]` Ticket `qrToken` is empty on counter cash tickets — signing is Week 3 (ADR 0008)
- `[ ]` `trips.seatsAvailable`/`seatsBooked` not maintained after publish — needs the seat-write trigger
  and the expired-hold sweeper (background functions, not part of the 19 callables)
- `[ ]` Week 3 payment callables (initiate, refunds) not started
- `[ ]` 10 composite indexes requested by the backend are not yet in `firestore.indexes.json`

## 8c. Week 3 — payments (in progress)

- `[x]` `payments-initiatePayment` — amount from the booking, one hold extension capped at 15 min
- `[x]` `payments-getPaymentStatus` — server-to-server query after 30 s, same processor as webhooks
- `[x]` `payments-requestRefund` — append-only refund doc, total never exceeds the amount paid
- `[x]` `payments-decideRefund` — approve calls the provider, then REFUNDED + ledger REFUND entry
- `[x]` `payments-resolvePaymentException` — REFUND / REBOOK resolutions on a lost-seat payment
- `[x]` `payments-mockCompletePayment` — dev only, refused in production
- `[x]` `payments-webhook` (`onRequest`) — HMAC over the raw body, 5-min replay window, durable
  receipt per provider event, duplicate → 200 `duplicate`
- `[x]` `functions/src/lib/qr.ts` — Ed25519 ticket signing, `kid` rotation, manifest signature
- `[x]` `functions/src/modules/payments/providers.ts` — provider port, mock adapter, signature helpers
- `[x]` **15 new tests** (signature, replay window, refund caps, refund completion, idempotency)
- `[x]` `ticketing-*` (4 callables): get, retrieve by reference, PDF link, reprint
- `[x]` `boarding-*` (6 callables): validateScan, manualBoard, getManifest,
  designateOfflineDevice, downloadOfflineManifest, syncOfflineEvents
- `[x]` `BOARDING_TRANSITIONS` added to the shared state machines (ISSUED → BOARDED only)
- `[x]` **29 new tests** (ticketing 11, boarding 18); functions total 212
- `[x]` `payments-reconcilePending` scheduled job (`payments/background.ts`, europe-west1)
- `[x]` `releaseExpiredHolds` + `onSeatWritten` (`inventory/background.ts`); sweeper also expires
  `PENDING_PAYMENT` bookings and emits `BOOKING_CANCELLED` with `reason: 'HOLD_EXPIRED'`
- `[x]` Outbox drain (`notifications/background.ts`): marks PROCESSED with `delivered: false`,
  `MAX_ATTEMPTS = 5`, 30-day TTL. Nothing is sent — no provider is configured.
- `[ ]` Ticket PDF rendering returns `NOT_IMPLEMENTED` (fails closed, no broken URL)
- `[~]` Webhook not exercised end to end (needs the emulator; Java now installed)

## 8d. Week 4 — tracking and crew operations (backend)

- `[x]` `tracking-registerDevice` — tenant-owned `devices/{deviceId}`, assigned to the caller, audited
- `[x]` `trips-startTrip` — SCHEDULED → BOARDING, assigned crew or `trip:manage`
- `[x]` `trips-advanceTripStatus` — BOARDING → DEPARTED → IN_TRANSIT → ARRIVED via `TRIP_TRANSITIONS`
- `[x]` `trips-completeTrip` — ARRIVED → COMPLETED, `isPublic: false`
- `[x]` `trips-reportDelay` — sets `delayMinutes`, appends `DELAY_REPORTED`
- `[x]` `tracking-publishLocations` — batch ≤120, rejects >5 min future and >24 h backlog,
  writes `tripLocations/{tripId}` plus `history/{deviceId}_{ms}`, latest only moves forward
- `[x]` `tracking-getFleetOverview` — tenant-scoped; returns trackable trips with their latest fix,
  speed and a `stale` flag (>5 min), `generatedAt` (FR-TRK-005); output schema `fleetOverviewOutput`
- `[x]` `advanceTripStatusInput` now allows `DEPARTED` (the state machine has no BOARDING → IN_TRANSIT)
- `[x]` `estimateEta` — haversine distance + rounded-up ETA, default 60 km/h, parked fallback (FR-TRK-004)
- `[x]` `tracking/gps-provider.ts` — `GpsProvider` port + `createMockGpsProvider()` behind
  `assertNotProduction` ("MOCK — not for production") (FR-TRK-006)
- `[x]` **27 new tests** in `functions/test/tracking.test.ts`
- `[x]` Location-history TTL field `expiresAt` = recordedAt + 30 days (`HISTORY_TTL_DAYS`); the
  Firestore TTL policy itself is a DevOps step (DATABASE_SCHEMA §4)
- `[x]` Live-location rules — `tripLocations/{tripId}` public while `isPublic`, staff, platform;
  `history` managers/platform via the parent trip; covered by the 2261-test rules suite
- `[x]` `useTripLocation` in `packages/api-client` — `onSnapshot` on `tripLocations/{tripId}`
- `[x]` `LiveMap` in `packages/ui` — MapLibre 5.24.1, imported on mount only (SSR-safe), blank
  canvas with no `tileUrl` so no tile licence is needed in dev; markers, optional path, bounds fit
- `[x]` Customer web `/track/[tripId]` — live position, speed, distance remaining, ETA with an
  "estimate only" disclaimer, plus the map
- `[x]` Operator web `/tracking` — live fleet map + vehicle table, gated on `tracking:fleet.read`
- `[x]` Platform admin `/tracking` — operator picker, cross-tenant read via `targetOperatorId`
- `[x]` `useFleetOverview` and the Week 4 trip-action hooks in `packages/api-client`
  (`Week4CallableName` added to `WebCallableName`)
- `[ ]` Flutter crew app — `apps/crew-mobile` is still a README stub (Flutter not installed)

## 8e. Week 5 — parcels (backend)

- `[x]` `parcels-registerParcel` — tenant-scoped, unique tracking number via `uniqueKeys`, signed
  `BIP1` label token, `REGISTER` event, audited, idempotent (`KEY`)
- `[x]` `parcels-scanParcel` — every action through `PARCEL_TRANSITIONS`; `LOAD`/`DEPART` need a
  trip; accepts a signed label token or a tracking number; appends an immutable event
- `[x]` `parcels-assignToTrip` — load/offload without a scan, audited
- `[x]` `parcels-getTripParcelManifest` — LOADED and IN_TRANSIT parcels for one trip
- `[x]` `parcels-trackParcel` — PUBLIC, no names or phone numbers, live trip only while loaded or
  in transit
- `[x]` `parcels-collectParcel` — 6-digit OTP, 5-attempt lockout, 72 h TTL, `parcelCollections/{id}`
  created with `create()` so a duplicate collection is impossible, idempotent (`KEY`)
- `[x]` `parcels-resendCollectionOtp` — new code, attempts reset, masked recipient, 7-day TTL grace
- `[x]` `parcels-cancelParcel` — only from a cancellable status, `CANCEL` event, audited
- `[x]` `parcelEventsPath` in `functions/src/lib/paths.ts`
- `[x]` **23 tests** in `functions/test/parcels.test.ts`
- `[ ]` Mobile-money parcel payment fails closed with `NOT_IMPLEMENTED` until the provider flow
- `[ ]` Parcel label PDF and the web/mobile scan flows
- `[ ]` SMS OTP delivery (the OTP is stored hashed; nothing is sent yet)

## 9. Verification run

Run from the repo root on 2026-12-04 after Week 3 landed.

| Command                | Result                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `npm run build`        | **pass** — shared `tsc`, functions `tsc --noEmit` + esbuild (996.7 kb), seed `tsc` |
| `npm run typecheck`    | **pass** — 10 workspaces, 0 errors                                                 |
| `npm run lint`         | **pass** — `eslint .`, 0 problems                                                  |
| `npm run format:check` | **pass** — all files Prettier-clean                                                |
| `npm test`             | **pass** — 430 tests in 8 workspaces                                               |
| `npm run test:rules`   | **pass** — 4 files, 2261 tests, 0 failed (emulator, Firestore 8086)                |
| `npm run build:web`    | **pass** — platform-admin, operator-web, agent-web, customer-web all `next build`  |

Test breakdown:

| Workspace              | Files  | Tests   |
| ---------------------- | ------ | ------- |
| `@bus-it/api-client`   | 2      | 7       |
| `@bus-it/shared`       | 4      | 68      |
| `@bus-it/ui`           | 3      | 19      |
| `@bus-it/functions`    | 18     | 298     |
| `@bus-it/operator-web` | 3      | 20      |
| `@bus-it/seed`         | 3      | 18      |
| **Total**              | **33** | **430** |

`@bus-it/rules-tests` is generated from the rules matrix, so its count (2261) is far larger than the 91
hand-written cases it started with. It needs Java on `PATH` and a free Firestore port (8086, so it does not
collide with the demo emulator on 8085).

Not executed: `functions/test/integration/`, Playwright e2e (needs a running app + emulators), seed against
a live emulator.

---

## 10. Repairs made after the two agent failures

The Frontend and Security agents were terminated by a 5-hour API rate limit. Their files were on disk but
unverified. Five defects were found and fixed:

| #   | File                                                      | Defect                                                                                         | Fix                                        |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1   | `packages/ui/src/components/form.tsx`                     | missing `'use client'`; `useForm` resolved in a Server Component, failing **both** Next builds | added `'use client'`                       |
| 2   | `packages/ui/test/contrast.test.ts`                       | unused `@ts-expect-error`; untyped `preset.theme` access (3 typecheck errors)                  | removed directive, typed the preset access |
| 3   | `apps/operator-web/src/components/seat-layout-editor.tsx` | unused `Button` import                                                                         | removed                                    |
| 4   | `packages/api-client/src/auth.tsx`                        | `ApiError` imported as a value, used only as a type                                            | `type ApiError`                            |
| 5   | `packages/api-client/src/reads.ts`                        | same                                                                                           | `type ApiError`                            |

Also verified: the Database Engineer's report of deleting a `node_modules` folder removed only
`tools/seed/node_modules`; the root install (268 entries) is intact.

---

## 11. Agent map outcome

| Agent              | Model  | Duration | Tokens | Outcome                                               |
| ------------------ | ------ | -------- | ------ | ----------------------------------------------------- |
| Solution Architect | Opus   | 37m 15s  | 278.5k | finished — docs, ADRs, shared, skeleton               |
| Project Planner    | Sonnet | 2m 8s    | 77.4k  | finished — ROADMAP, TASKS                             |
| Backend Engineer   | Sonnet | 20m 43s  | 253.4k | finished — 26 callables, 96 tests                     |
| Database Engineer  | Sonnet | 1m 45s   | 261.6k | finished — 89 indexes, seed, 18 tests                 |
| Security Engineer  | Opus   | 33m 31s  | 259.3k | **rate-limited** — files complete, 91 tests unrun     |
| Frontend Engineer  | Sonnet | 33m 57s  | 316.3k | **rate-limited** — files complete, 5 defects repaired |

---

## 12. Blocked or deferred

- `[ ]` **Commits** — git identity unset. Nothing is committed; 287 files are untracked.
- `[ ]` **Rules tests** — install Java JDK 11+.
- `[ ]` **Emulator integration tests** — same Java blocker.
- `[ ]` **Flutter crew app** — install Flutter SDK (Week 4).
- `[ ]` **Real Firebase project** — create on Blaze, replace `bus-it-dev`.
- `[ ]` Audit log viewer is scheduled Week 6 in the backend plan, though the admin UI page exists.
- `[ ]` Trip seat generation is written but not wired; plugs in when trips publish in Week 2.
- `[ ]` Deactivating a city still used by active stations is not blocked (logged gap).
- `[ ]` Trip seat-count counter contention — deferred to the architect in Week 2.
- `[ ]` `DATABASE_SCHEMA.md` route `stationIds` — now documented (line 118).

---

## 13. Decisions needed from the product owner

1. Data residency: is `africa-south1` acceptable under Zambia's Data Protection Act 2021, given Firebase
   Auth metadata is stored outside Africa?
2. Booking fee: added on top of the fare (current default) or deducted from the operator's share?
3. Customer cancellation and refund policy — currently only operators and platform staff can cancel.
4. Can one person hold two roles (e.g. conductor + parcel agent)?
5. First mobile money provider/aggregator.
6. SMS provider.
7. Brand assets: vector/SVG logo and official hex values (`BRAND_COLOURS_ARE_OFFICIAL = false`).
8. May scheduled functions run in `europe-west1` (no Cloud Scheduler in `africa-south1`)?
9. App Hosting vs frameworks-aware Hosting.
10. Licensed map tile provider and budget.
11. Git author name and email, so the baseline can be committed.
