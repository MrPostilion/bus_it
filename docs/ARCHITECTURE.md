# Bus-It Architecture (MVP 1, Firebase)

Status: baseline, 2026-12-04. Owner: Solution Architect. Source brief: `docs/MASTER_PROMPT.md`. Decisions: `docs/adr/`.

Bus-It is a multi-tenant marketplace: independent bus operators (tenants) sell seats and carry parcels; customers search and buy across operators; the platform administers everything. MVP 1 runs entirely on Firebase / Google Cloud (ADR 0001). The application name is configurable and defaults to **Bus-It** (ADR 0018).

Conventions used throughout: instants are stored in UTC and displayed in Africa/Lusaka (CAT, UTC+2, no DST); money is integer ngwee (`*Minor`, ZMW); tenant-owned documents carry `operatorId`.

---

## 1. System context

![Bus-It system architecture](architecture.svg)

Actors: Platform Super Administrator, Platform Support Officer, Operator Administrator, Operator Manager, Ticket Sales Agent, Parcel Agent, Driver, Conductor, Customer (brief §5).

## 2. Components

| Component             | Tech                                 | Responsibility                                                                            |
| --------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `apps/customer-web`   | Next.js PWA                          | Search, seat selection, booking, payment status, QR tickets, bus and parcel tracking      |
| `apps/operator-web`   | Next.js                              | Fleet, layouts, routes, trips, employees, dashboard, reports                              |
| `apps/agent-web`      | Next.js                              | Cashier shifts, counter sales, reprints, parcel registration/scans/collection             |
| `apps/platform-admin` | Next.js                              | Operator onboarding, commissions, transactions, refunds, settlements, audit               |
| `apps/crew-mobile`    | Flutter                              | Assigned trips, start/complete, QR scanning (online/offline), GPS, parcel scans           |
| `functions/`          | Cloud Functions 2nd gen, TS, Node 22 | All business logic and every sensitive write                                              |
| `packages/shared`     | TS + Zod                             | Contract: enums, roles, schemas, callable registry, document types, state machines, money |
| Firestore             | Native mode, `africa-south1`         | System of record incl. seat inventory                                                     |
| Storage               | Cloud Storage for Firebase           | Logos, parcel photos, signatures, generated PDFs/CSVs                                     |
| Auth                  | Firebase Auth + Identity Platform    | Phone OTP, email+password, TOTP MFA, custom claims                                        |

**Region.** Callables, the webhook endpoint and Firestore triggers run in `africa-south1` (Johannesburg, 2nd gen only), co-located with the Firestore database. Scheduled functions run in `europe-west1` because Cloud Scheduler is not available in `africa-south1` (ADR 0002).

## 3. Module map (functions/src/modules)

Each module = `handlers.ts` (thin, built with `lib/callable()`) → `service.ts` (pure, unit-tested) → `repository.ts` (its own collections only). Cross-module calls go through service exports.

| Module        | Owns collections                                                                             | Callables / triggers (see API spec)                                                           | Depends on                     |
| ------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------ |
| auth          | users                                                                                        | auth-getMyProfile, auth-updateMyProfile, auth-createPlatformUser, auth-deactivatePlatformUser | audit                          |
| tenancy       | (cross-cutting lib)                                                                          | tenant resolution helpers used by all modules; no callables                                   | —                              |
| operators     | operators, operatorEmployees, commissionRules (read)                                         | operators-* incl. employees and claims                                                        | auth, audit                    |
| fleet         | seatLayouts, buses                                                                           | fleet-*                                                                                       | operators                      |
| routes        | cities, stations, routes                                                                     | routes-* (cities, stations, routes)                                                           | operators                      |
| trips         | trips, trips/*/events, scheduleLocks                                                         | trips-* (schedule, publish, cancel, start/advance/complete, delay, search)                    | fleet, routes, inventory       |
| inventory     | trips/*/seats, seatHolds                                                                     | inventory-holdSeats/releaseHold/blockSeats; scheduled releaseExpiredHolds; seat trigger       | trips                          |
| bookings      | bookings                                                                                     | bookings-*                                                                                    | inventory, payments, ticketing |
| ticketing     | tickets                                                                                      | ticketing-*                                                                                   | bookings                       |
| payments      | payments(+attempts), paymentWebhooks, refunds, cashierShifts, ledgerEntries, commissionRules | payments-* + webhook + reconcile job                                                          | bookings, parcels, ticketing   |
| boarding      | trips/*/boardingEvents                                                                       | boarding-*                                                                                    | ticketing, trips               |
| tracking      | tripLocations(+history), devices                                                             | tracking-*                                                                                    | trips                          |
| parcels       | parcels(+events), parcelCollections, parcelOtps                                              | parcels-*                                                                                     | trips, payments, notifications |
| notifications | notifications, pushTokens, outboxEvents (dispatch)                                           | notifications-*, outbox trigger, reminder/retry jobs                                          | —                              |
| reporting     | dailyStats, settlementStatements                                                             | reporting-*                                                                                   | payments (ledger)              |
| audit         | auditLogs, supportCases                                                                      | audit-* + `lib/audit.ts` helper                                                               | —                              |

Shared plumbing in `functions/src/lib`: `firebase.ts` (admin init), `config.ts` (region, env, mock guard), `with-auth.ts` (`callable()` wrapper), `auth-context.ts`, `errors.ts`, `logger.ts`, `audit.ts`, `idempotency.ts`, `ids.ts`, `clock.ts`.

### Request pipeline (`callable()`)

1. Correlation id (`x-correlation-id` or new UUID) bound to a structured logger.
2. App Check enforced (deployed); `devOnly` callables rejected in production.
3. Auth: decode claims `{role, operatorId, cv}`; staff → read `users/{uid}` (ACTIVE, `claimsVersion == cv`), MFA check for privileged roles; effective permissions = role defaults + grants − revokes.
4. Registry permission check (`CALLABLES[name].access`).
5. Strict Zod input validation.
6. Handler: tenant via `requireTenant(ctx, input.targetOperatorId)`, then service call; audit written in the same transaction.
7. Output validated against the contract (strict outside production).
8. Errors mapped to `HttpsError(code, message, {appCode, correlationId, fields?, meta?})`.

## 4. Booking → payment → ticket → boarding

```
Customer PWA                 Functions                                  Firestore
 search ──────────► trips-searchTrips ─────────────── query trips.searchKeys + departureAt
 seat map ◄──────────────────────────────── onSnapshot trips/{id}/seats (public, no PII)
 select seats ────► inventory-holdSeats (idempotencyKey)
                      TX: read trip + seat docs; all AVAILABLE or expired HELD?
                          yes → seats HELD(holdId, +10 min); seatHolds/{holdId}; idempotency rec
                          no  → SEAT_UNAVAILABLE {seats}
 passengers ──────► bookings-createBooking(holdId, passengers, contact)
                      TX: hold ACTIVE & owned & not expired; fare from trip snapshot; commission rule;
                          bookings/{id} PENDING_PAYMENT; bookingRef uniqueness doc
 pay ─────────────► payments-initiatePayment(bookingId, provider, msisdn, idempotencyKey)
                      TX: payments/{id} INITIATED (+paymentRef uniq); maybe extend hold once (≤15 min)
                      provider.initiate() → PENDING; attempts/{n}
 (phone prompt)                       Provider ──► POST /v1/payments/webhooks/{provider}
                      verify HMAC + timestamp → create paymentWebhooks/{provider__eventId} (dup → 200)
                      TX: payment PENDING→SUCCESSFUL (amount/currency must match)
                          seats with holdId == booking.holdId → BOOKED; hold CONVERTED
                          booking CONFIRMED; tickets/{id} ISSUED with Ed25519 QR (ticketNo uniq)
                          ledger: GROSS_RECEIPT, PLATFORM_COMMISSION, [BOOKING_FEE], OPERATOR_NET
                          outbox: BOOKING_CONFIRMED  → trigger → SMS/push + dailyStats
                      seat lost after expiry → booking PAYMENT_EXCEPTION + refund flow
 poll ────────────► payments-getPaymentStatus (server query to provider if stale)
 ticket ◄────────── onSnapshot tickets where customerUid == uid (QR rendered client-side)

Counter: bookings-createCounterBooking does hold + booking + (cash) payment SUCCESSFUL + tickets +
ledger + cashier-shift increments in ONE transaction using the same inventory service.

Boarding (online): crew scans → boarding-validateScan
   verify sig/kid → ticket → trip match → status ISSUED & payment SUCCESSFUL → stop check (AMBER)
   TX: ticket ISSUED→BOARDED + trips/{id}/boardingEvents/{id}; concurrent duplicate → RED ALREADY_BOARDED
```

Hold expiry: transactions treat expired HELD as AVAILABLE; `inventory-releaseExpiredHolds` (every minute, europe-west1) tidies seat docs and marks holds/bookings EXPIRED.

## 5. Tracking flow

1. Driver/conductor taps **Start trip** → `trips-startTrip` (assigned crew only; BOARDING→DEPARTED; trip event; outbox).
2. Crew app collects fixes (moving 15–30 s, stationary 60 s), buffers in sqflite, uploads batches to `tracking-publishLocations` (≤ 120 points).
3. Function validates crew assignment, trackable status, timestamp skew (≤ 5 min future), speed plausibility; writes `tripLocations/{tripId}/history/{deviceId}_{recordedAtMs}` (dedupes re-uploads) and updates `tripLocations/{tripId}` if newer, including geohash, distance remaining and ETA estimate.
4. Customers and parcel trackers `onSnapshot` the latest doc (public while trip `isPublic`); UI warns when older than 120 s.
5. `trips-completeTrip` stops tracking (ARRIVED→COMPLETED); boarded tickets → USED; unboarded ISSUED → EXPIRED (via outbox).

## 6. Parcel flow

```
REGISTERED ─► PAYMENT_PENDING ─► ACCEPTED ─► AWAITING_DISPATCH ─► LOADED ─► IN_TRANSIT ─► ARRIVED
    │  (cash: straight to ACCEPTED)                 ▲      │ (unload)                         │
    └─► CANCELLED                                   └──────┘                                  ▼
                       EXCEPTION ◄── most states        READY_FOR_COLLECTION ─► COLLECTED (OTP + proof)
                                                                              ├► RETURNED / DELIVERED
```

- `parcels-registerParcel` (agent, open shift): parcel + tracking number (uniq) + signed `BIP1` label token + REGISTERED event; cash → payment SUCCESSFUL + ACCEPTED in the same transaction; mobile money → PAYMENT_PENDING until webhook.
- `parcels-scanParcel` (label QR or tracking number + action): `PARCEL_SCAN_ACTION_TARGET` + `PARCEL_TRANSITIONS` enforce validity; each transition writes `parcels/{id}/events/{eventId}` (from/to, time, station, location, employee, trip, notes). LOAD/DEPART need a trip.
- At READY_FOR_COLLECTION an OTP (6 digits, 72 h, 5 attempts) is generated, stored only as an HMAC hash in `parcelOtps/{parcelId}` and sent to the recipient by SMS via the outbox.
- `parcels-collectParcel`: OTP valid + employee confirmation + proof (collector name, optional ID last-4, optional signature) → `parcelCollections/{parcelId}` created with `create()` (second attempt fails: PARCEL_ALREADY_COLLECTED) + COLLECTED event, in one transaction. The label QR never authorises release.
- Public `parcels-trackParcel` returns status, city-level events and `liveTripId` while LOADED/IN_TRANSIT; no names or phone numbers.

## 7. Offline boarding design (ADR 0017)

- One designated device per trip (`trips.offlineScanner`), set by `boarding-designateOfflineDevice`.
- Before departure it downloads a signed manifest (`BIM1` signature) plus QR public keys; stores in sqflite.
- Offline scans validate the QR signature locally, look up the manifest, track boarded state locally, and record events with a monotonic `deviceSeq`.
- On reconnect `boarding-syncOfflineEvents` applies events idempotently (`{deviceId}_{deviceSeq}`), marks `mode: OFFLINE`, and flags conflicts (`syncConflict`) when the server state disagrees (boarded elsewhere, cancelled after download).
- Tickets sold after download are unknown offline → AMBER manual verification. Counter sales themselves always require connectivity (brief §15).

## 8. Mapping of the original stack requirements

| Brief requirement                          | Firebase realisation                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Go modular monolith, REST, OpenAPI 3.1     | Functions modular monolith; callables + Zod registry; webhook `onRequest` (ADR 0002, 0011)                                                               |
| API versioning                             | Callable names are stable; breaking changes add `<action>V2`; webhook path `/v1/...`                                                                     |
| PostgreSQL tables, FKs, unique constraints | Firestore collections (DATABASE_SCHEMA.md); integrity in transactions; `uniqueKeys` (ADR 0014)                                                           |
| Transactions + row locks for seats         | Firestore transactions over per-seat docs (ADR 0003)                                                                                                     |
| Redis holds/TTL                            | `holdExpiresAt` in seat docs; expiry evaluated in-transaction; sweeper job                                                                               |
| PostGIS                                    | GeoPoint + geohash + haversine (ADR 0006)                                                                                                                |
| WebSockets                                 | `onSnapshot` on seats, `tripLocations`, own tickets                                                                                                      |
| Background workers                         | Outbox trigger + scheduled functions (ADR 0015)                                                                                                          |
| Docker Compose                             | Emulator Suite (ADR 0012) — needs Java 11+, not installed on this machine                                                                                |
| slog / OTel / Prometheus                   | Structured Cloud Logging + correlation ids; metrics via log-based metrics; OTel deferred (ADR 0013)                                                      |
| R2/S3                                      | Cloud Storage for Firebase with signed URLs                                                                                                              |
| Rate limiting                              | App Check on all callables; per-user hold limits; `rateLimits` buckets on PUBLIC callables (search, track parcel) and OTP endpoints; `maxInstances` caps |
| CSRF/XSS                                   | Callables use bearer ID tokens (no cookies → no CSRF); Next.js escaping + CSP headers                                                                    |
| Secrets                                    | Secret Manager via `defineSecret`; nothing in code or `.env` committed                                                                                   |
| Session revocation                         | Disable user + revoke refresh tokens + `claimsVersion` bump checked per call (ADR 0005)                                                                  |
| Backup/recovery                            | Firestore PITR (7 days) + scheduled daily exports to a GCS bucket (DevOps, Week 6)                                                                       |
| Retention                                  | Firestore TTL policies on `expiresAt` (holds, idempotency, outbox, location history, OTPs, rate limits); financial and audit records never TTL'd         |

## 9. Security architecture summary

Defence in depth: App Check → Auth → claims + users-doc check → permission → tenant → state machine → transaction → rules (deny client writes). Privileged roles require TOTP MFA. QR tokens are Ed25519-signed with rotation (ADR 0008). Webhooks are HMAC-verified, timestamp-bounded and deduplicated (ADR 0009). Logs are redacted; audit is append-only and sunk to a locked bucket. PII minimisation: seat docs, QR payloads, public tracking and boarding responses carry no phone numbers. `SECURITY.md` (Security Engineer) holds the threat model and rules. No compliance (ASVS, Zambia Data Protection Act) is claimed without formal verification.

## 10. Extraction path to Go / PostgreSQL

- The contract (`packages/shared` schemas + `CALLABLES`) is transport-neutral: each callable maps 1:1 to a REST endpoint (table in API_SPECIFICATION.md §3). A Go service can implement the same request/response JSON; clients swap `httpsCallable` for a fetch client behind the same typed wrapper.
- Services are pure and depend on repository interfaces, so a module can be re-implemented module-by-module (strangler pattern) — start with inventory+bookings+payments (the transactional core) into Postgres with `SELECT ... FOR UPDATE` / unique constraints; keep Firestore as a read model for real-time views (seat maps, bus location) fed by the outbox.
- Collections map to tables directly: top-level collections → tables with `operator_id`; embedded arrays (stops, cells, passengers, fares) → child tables; `uniqueKeys` → UNIQUE constraints; `ledgerEntries` → append-only table with revoked UPDATE/DELETE.
- Data migration: BigQuery/Firestore export → transform → load; dual-write via outbox during cut-over.
- Auth stays on Firebase Auth (the brief already chose it); Go verifies ID tokens with the Admin SDK.

## 11. Known Firebase limitations and mitigations

| Limitation                                                                                                                         | Impact                                                           | Mitigation                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transaction contention on hot trips (holiday departures)                                                                           | Retries/aborts when many users hit the same seats                | Contention is per seat doc; trip doc only read; max 6 seats per hold; transactions retry 5×; client shows "seat just taken" and refreshes the map; k6 test with 200 concurrent buyers per trip                      |
| ~1 sustained write/s per document                                                                                                  | Counters on trip/day docs                                        | No counters in hot transactions; `seatsAvailable`/`dailyStats` updated by triggers with `FieldValue.increment`; shard if needed                                                                                     |
| 500 writes per transaction/batch                                                                                                   | Trip publish (≤100 seats), trip cancel cascades, bulk scheduling | Seat creation in one batch (≤100); cascades processed via outbox in chunks of 400; bulk trips one transaction per date                                                                                              |
| Transaction time limit (270 s) and read-before-write rule                                                                          | Complex flows                                                    | Keep transactions small; all reads first; heavy work (PDFs, notifications) outside via outbox                                                                                                                       |
| Query limits: no joins, inequality on limited fields, `in`/`array-contains-any` ≤ 30 values, `!=` limits, composite indexes needed | Search, reports                                                  | Precomputed `searchKeys` (array-contains) + `departureAt` order; denormalised names on trips/tickets; `dailyStats` aggregates; `count()`/`sum()` aggregation queries; BigQuery export for heavy analytics (Week 6+) |
| No unique constraints / FKs                                                                                                        | Duplicates, dangling refs                                        | `uniqueKeys` in transactions (ADR 0014); existence checks in services; immutable snapshots                                                                                                                          |
| Cold starts (2nd gen, Node)                                                                                                        | 1–3 s first call                                                 | Bundle with esbuild, lazy-init admin SDK, `minInstances: 1` on holdSeats, createBooking, initiatePayment, webhook, validateScan, publishLocations during pilot hours (cost noted)                                   |
| Cost: per-read/write billing, function invocations, Tier 2 region pricing                                                          | Budget surprises                                                 | onSnapshot only on small docs; history TTL; `maxInstances` caps; budget alerts; seat maps limited to one trip per listener                                                                                          |
| Scheduler unavailable in africa-south1                                                                                             | Scheduled jobs cross-region                                      | europe-west1 jobs; correctness never depends on them                                                                                                                                                                |
| Firebase Auth user data stored outside Zambia/Africa                                                                               | Data protection review                                           | Minimal PII in Auth (phone/email only); DPA assessment by Security/legal (open question)                                                                                                                            |
| Emulator needs Java                                                                                                                | Local integration tests blocked on this machine                  | Install JDK 11+ (ADR 0012)                                                                                                                                                                                          |

## 12. Open questions for the product owner

1. Data residency: is hosting Firestore in South Africa (`africa-south1`) and Auth metadata globally acceptable under Zambia's Data Protection Act, or is a legal review needed first?
2. Booking fee: charged to the customer on top of the fare (current default `bookingFeeBorneBy: CUSTOMER`) or deducted from the operator?
3. Customer cancellation/refund policy (cut-off times, fees) — not in the brief; MVP 1 allows only operator/platform cancellation.
4. Can one person hold two roles (e.g. conductor and parcel agent)? MVP 1 assumes one role per account.
5. Which mobile money aggregator/provider first, and when will sandbox credentials and webhook specs be available?
6. SMS provider for OTP-to-recipient and booking SMS (and Firebase phone-auth SMS cost/coverage in Zambia).
7. Official brand hex values and a vector (SVG) logo suitable for favicons and print on white.
8. Confirm `onSchedule` in `europe-west1` is acceptable (alternative: Cloud Tasks / external scheduler targeting an africa-south1 HTTP function).
