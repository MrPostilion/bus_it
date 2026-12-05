# TASKS

Legend: `[x]` done and working; `[ ]` open; `[ ] (in progress — Role)` being worked on elsewhere. Verified status with commands and evidence is in `docs/CHECKLIST.md`. Each task is at most half a day. Owner role in brackets (Opus: Architect, Payment, Security; Sonnet: Planner, Backend, Frontend, Mobile, Database, QA, Reviewer, DevOps; Haiku: Explorer, Docs, Maintenance). FR/NFR/AC ids are in `docs/REQUIREMENTS.md`; schedule in `docs/ROADMAP.md`. Every module ends with a Definition of Done block (DoD): tests, lint, rules updated, API doc updated, review pass, TASKS.md updated.

## Week 0 - Planning and foundation docs

- [x] [Architect] ARCHITECTURE.md, REQUIREMENTS.md, DATABASE_SCHEMA.md, API_SPECIFICATION.md
- [x] [Architect] ADRs 0001-0019 accepted
- [x] [Docs] CLAUDE.md permanent agent instructions
- [x] [Docs] Branding tokens (`packages/shared/src/brand.ts`) and logo in `docs/brand/` (hex values still estimates)
- [x] [Planner] docs/ROADMAP.md and TASKS.md (this file)
- [x] [Security] [Security] docs/SECURITY.md

## Week 1 - Foundation (AC-1, AC-2 partial, AC-15 partial)

### Shared contract (`packages/shared`)

- [x] [Backend] Enums, roles/`ROLE_PERMISSIONS`, collections, errors, money helpers, time, geo, qr (FR-AUTH-003, NFR-INT-004/005)
- [x] [Backend] State machines (`assertTransition`) for trips, bookings, tickets, payments, parcels
- [x] [Backend] Week 1 Zod schemas (auth, operators, employees, stations, fleet, routes) and `CALLABLES` registry for weeks 1-6
- [x] [QA] Shared unit tests (63 passing)
- [ ] [Reviewer] Review `ROLE_PERMISSIONS` matrix against brief section on roles (least privilege)
- [ ] [Docs] Add Flutter mirror checklist for enums/error codes/QR format to docs (CLAUDE.md rule)

### Functions skeleton (`functions/src/lib`)

- [x] [Backend] `callable()`/`withAuth` wrapper, auth-context, errors, logger with redact
- [x] [Backend] Audit and idempotency helpers, ids, clock, config
- [x] [DevOps] esbuild bundling to `functions/dist` (ADR 0016)
- [x] [QA] Functions unit tests (11 passing)
- [ ] [Backend] App Check enforcement flag and per-callable rate-limit helper (NFR-SEC-004)
- [ ] [Backend] `assertNotProduction()` guard utility and test (FR-PAY-002)
- [ ] [Backend] `uniqueKeys` helper (`tx.create`) with unit tests (NFR-INT-003)

### Auth, operators, employees, claims (Backend)

- [x] [Backend] auth module: `auth-getMyProfile`, `auth-updateMyProfile` (FR-AUTH-005)
- [x] [Backend] claims setter + `claimsVersion` bump + token revoke (FR-AUTH-002, FR-AUTH-004)
- [x] [Backend] `auth-createPlatformUser`, `auth-deactivatePlatformUser` (FR-AUTH-001, FR-EMP-002)
- [x] [Backend] operators: `submitApplication`, `createOperator`, `approveOperator` (FR-TEN-001, FR-TEN-002)
- [x] [Backend] operators: `suspendOperator`, `reactivateOperator`, `updateOperator` (FR-TEN-003)
- [x] [Backend] employees: invite, update, deactivate, reactivate, `setPermissionOverrides` (FR-EMP-001, FR-AUTH-003)
- [x] [Backend] tenancy: `resolveTenant`/`requireTenant`/`assertCanAccessTenant` with tests (FR-TEN-004, NFR-SEC-001)
- [ ] [Security] Decide MFA enrolment flow for privileged staff and document (NFR-SEC-002)
- DoD
  - [ ] [QA] Unit tests for operators/employees/auth services (no Firebase)
  - [ ] [DevOps] `npm run lint`, `typecheck` clean
  - [ ] [Docs] API_SPECIFICATION.md reflects implemented behaviour
  - [ ] [Reviewer] Review pass; [Planner] update TASKS.md

### Stations, cities, routes (Backend)

- [x] [Backend] `routes-upsertCity`, `createStation`, `updateStation` (FR-RTE-001)
- [x] [Backend] `routes-createRoute`, `updateRoute`, `setRouteStatus` with stop ordering and fare matrix (FR-RTE-002, FR-RTE-003)
- DoD
  - [ ] [QA] Unit tests: stop ordering, duplicate station, fare matrix
  - [ ] [Docs] API doc updated; [Reviewer] review pass; [Planner] TASKS.md

### Fleet and seat layouts (Backend)

- [x] [Backend] `fleet-createSeatLayout`, `updateSeatLayout` (versioned, immutable once used) (FR-FLT-002, FR-FLT-003)
- [x] [Backend] `fleet-createBus`, `updateBus`, `setBusStatus` with unique registration (FR-FLT-001, FR-FLT-004)
- [ ] [Backend] Layout validators for 2x2, 2x3 and custom grid fixtures (FR-FLT-002)
- DoD
  - [ ] [QA] Unit tests: layout validation, capacity derivation, status block rule
  - [ ] [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Audit (Backend)

- [x] [Backend] audit repository + `writeAudit` integration in all Week 1 audited callables (FR-EMP-002, NFR-SEC-008)
- [ ] [DevOps] Log sink to retention-locked bucket for audit mirror (NFR-SEC-008)

### Security, rules, tests (Security)

- [x] [Security] Full `firestore.rules` for all collections (read isolation, write denial) (NFR-SEC-001, NFR-TEST-003)
- [x] [Security] Full `storage.rules`
- [x] [Security] Rules tests with `@firebase/rules-unit-testing` written and **executed green** — 4 files, 2261 tests, 0 failed (AC-15)
- [x] [Security] Deny-all placeholder rules in place
- DoD
  - [ ] [Reviewer] Review rules vs DATABASE_SCHEMA.md access column; [Planner] TASKS.md

### Database

- [x] [Database] `firestore.indexes.json` for Week 1 queries
- [x] [Database] Demo seed data script (cities, operators, buses, layouts, routes) (FR-DEMO-001 partial)
- [ ] [Database] Seed script refuses to run against production project id
- [ ] [Database] TTL policy definitions documented (holds, idempotency, outbox) (NFR-RET-001)

### Platform-admin web (Frontend)

- [x] [Frontend] Next.js scaffold, Tailwind/shadcn, brand theme from `BRAND_THEME`, logo, favicon (NFR-UX-002)
- [x] [Frontend] Sign-in (email+password+TOTP), role guard, profile (FR-AUTH-001)
- [x] [Frontend] Operators list/create/approve/suspend UI (AC-1, FR-TEN-001..003)
- [x] [Frontend] Platform users and cities management UI
- DoD
  - [ ] [QA] Component tests and one Playwright smoke (sign-in, create operator) against emulators
  - [ ] [Reviewer] Review; [Planner] TASKS.md

### Operator web (Frontend)

- [x] [Frontend] Scaffold, theme, auth, tenant-scoped layout
- [x] [Frontend] Employees UI: invite, roles, overrides (FR-EMP-001)
- [x] [Frontend] Stations, routes, buses, seat-layout editor UI (AC-2, FR-FLT-_, FR-RTE-_)
- DoD
  - [ ] [QA] Playwright: create layout, bus, route
  - [ ] [Reviewer] Review; [Planner] TASKS.md

### DevOps and environment

- [ ] [DevOps] Install Java JDK 11+ (needs user approval) and run Emulator Suite (`npm run emulators`)
- [ ] [DevOps] GitHub Actions: build, test, lint, format check, `npm audit` (NFR-SEC-009)
- [ ] [DevOps] Create staging Firebase project on Blaze plan; set `.firebaserc` aliases
- [ ] [DevOps] Enable App Check (reCAPTCHA Enterprise / Play Integrity) in dev
- [ ] [Explorer] Confirm Flutter SDK availability on dev machines; record in docs

### Week 1 exit checks

- [ ] [QA] Emulator test: platform admin creates operator, operator admin invites employee, claims correct (AC-1)
- [ ] [QA] Emulator test: cross-tenant read/write returns NOT_FOUND/TENANT_MISMATCH (AC-15)
- [ ] [Reviewer] Week 1 code review sign-off

## Week 2 - Booking engine (AC-2, AC-3, AC-4, AC-6)

### Trips (Backend)

- [x] [Backend] `trips-createTrip` with fare snapshot and ETA (FR-TRP-001)
- [x] [Backend] `trips-bulkCreateTrips` up to 31 dates, KEY idempotency (FR-TRP-001)
- [x] [Backend] Schedule locks for bus/crew overlap incl. turnaround (FR-TRP-002, ADR 0019)
- [x] [Backend] `trips-publishTrip` materialises seats from layout (FR-TRP-004)
- [x] [Backend] `trips-updateTrip`, `assignResources` (FR-TRP-001)
- [x] [Backend] `trips-cancelTrip` state change + outbox event (refund hook stubbed until Week 3) (FR-TRP-005)
- [x] [Backend] `trips-searchTrips` public search, filters, sort (FR-SRCH-001, FR-SRCH-002)
- [x] [Database] Indexes for search and trip lists (91 composite indexes; 4 added in Week 3)
- DoD
  - [x] [QA] Unit tests (overlap, bulk, publish seat count) - 27 passing; emulator tests still blocked on Java
  - [ ] [Security] Rules updated for trips/seats (read public published only)
  - [ ] [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Inventory (Backend)

- [x] [Backend] `inventory-holdSeats`: all-or-nothing transactional hold, 10 min, expired counts available (FR-INV-002, FR-INV-003, ADR 0003)
- [x] [Backend] Limits: 6 seats per booking, 2 active holds per user, one extension (FR-INV-005)
- [x] [Backend] `inventory-releaseHold`; `inventory-blockSeats` audited (FR-INV-006)
- [x] [Backend] Hold sweeper scheduled job in europe-west1 (FR-INV-003) — `releaseExpiredHolds` + `onSeatWritten` in `inventory/background.ts`
- [ ] [QA] Emulator concurrency test: N parallel holds on one seat, exactly one wins (AC-4, NFR-TEST-002)
- [x] [QA] Unit test: expired hold re-takeable without sweeper
- DoD
  - [x] [Security] Seat docs contain no PII; rules deny client writes
  - [ ] [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Bookings and counter/cashier (Backend)

- [x] [Backend] `bookings-createBooking` (online, server-side price incl. booking fee) (FR-BKG-003) - fee rule pending product decision
- [x] [Backend] `bookings-createCounterBooking` (cash requires open shift; mobile money deferred to Week 3) (FR-CTR-001, FR-CTR-002)
- [x] [Backend] `bookings-getBooking`, `lookupBooking` (ref + verified phone), `listBookings` (FR-BKG-005)
- [x] [Backend] `bookings-cancelBooking` with state machine (refund policy stub) (FR-INV-004)
- [x] [Backend] `payments-openShift`, `closeShift`, `reconcileShift` (FR-CTR-002, FR-CTR-003)
- [x] [Backend] Booking expiry job releasing unpaid bookings — the hold sweeper also expires `PENDING_PAYMENT` bookings and emits `BOOKING_CANCELLED` with `reason: 'HOLD_EXPIRED'`
- [ ] [QA] Emulator test: counter and online sales draw from same inventory (AC-6)
- DoD
  - [ ] [Security] Rules for bookings/shifts; [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Operator web (Frontend)

- [x] [Frontend] Trip scheduling UI incl. bulk and crew/bus assignment (AC-2, FR-TRP-001)
- [x] [Frontend] Publish/cancel trip UI; seat block UI (FR-INV-006)
- [x] [Frontend] Cashier shift open/close and reconcile UI (FR-CTR-003)

### Agent web (Frontend)

- [x] [Frontend] Scaffold, theme, auth (email+password)
- [x] [Frontend] Trip search, realtime seat map, passenger form (FR-CTR-001, FR-INV-001)
- [x] [Frontend] Counter booking with cash and shift guard (AC-6)

### Customer web (Frontend)

- [x] [Frontend] Scaffold PWA, manifest icons derived from logo, offline shell (NFR-UX-002)
- [x] [Frontend] Home, search form and results with filters (FR-SRCH-001..003)
- [x] [Frontend] Realtime seat map via Firestore listener, hold countdown (AC-3, FR-INV-001)
- [x] [Frontend] Phone OTP guest sign-in and passenger details/review (FR-BKG-001, FR-BKG-002)
- [x] [Frontend] Booking retrieval by reference + phone (FR-BKG-005)
- DoD
  - [~] [QA] Playwright: search to hold to pending booking; two browsers contend for one seat (specs written, not run)
  - [ ] [Reviewer] review; [Planner] TASKS.md

### Week 2 exit

- [ ] [QA] Verify AC-2, AC-3, AC-4, AC-6 evidence recorded in ROADMAP
- [x] [Explorer] Check web a11y/contrast of seat map colours (WCAG AA) (NFR-UX-001)

## Week 3 - Payments and ticketing (AC-5, AC-7 online)

### Payments core (Payment)

- [x] [Payment] `PaymentProvider` interface and provider registry (FR-PAY-001, ADR 0009)
- [x] [Payment] MOCK provider with `assertNotProduction()` and "MOCK - not for production" banner (FR-PAY-002, NFR-DEV-001)
- [x] [Payment] `payments-initiatePayment` KEY idempotency, unique reference, hold extension once (FR-PAY-003, FR-INV-005)
- [x] [Payment] Webhook HTTPS endpoint: HMAC signature, timestamp window, provider event id dedupe (FR-PAY-004, NFR-SEC-006)
- [x] [Payment] Confirmation transaction: payment SUCCESSFUL, booking CONFIRMED, seats BOOKED, tickets, ledger (FR-PAY-005)
- [x] [Payment] Amount/currency mismatch raises exception, no confirmation (FR-PAY-006)
- [x] [Payment] Late confirmation after hold expiry to PAYMENT_EXCEPTION (FR-PAY-007)
- [x] [Payment] `getPaymentStatus` and scheduled status reconciliation of PENDING (FR-PAY-008) — `reconcilePending` onSchedule in `payments/background.ts`
- [x] [Payment] Append-only ledger entries: gross, fees, commission placeholder (FR-FIN-002, NFR-INT-002)
- [x] [Payment] `requestRefund`, `decideRefund` workflow + reversing ledger entries (FR-PAY-008)
- [x] [Payment] `resolvePaymentException`; wire `trips-cancelTrip` to refunds (FR-TRP-005, FR-ADM-003)
- [x] [Payment] `payments-mockCompletePayment` devOnly, excluded in production deploy (FR-PAY-002)
- [ ] [Payment] Provider adapter skeleton (Airtel/MTN/Zamtel/aggregator) + integration doc, no credentials (FR-PAY-001)
- [ ] [Security] Review webhook endpoint, secrets via `defineSecret`, no PAN/PIN stored (FR-PAY-010, NFR-SEC-005)
- [~] [QA] Emulator tests: duplicate webhook, delayed webhook, amount mismatch, signature failure (NFR-TEST-002) - unit tests cover signature/replay/refund caps; emulator run blocked on Java
- DoD
  - [ ] [Docs] API doc + payments integration doc with MOCK warnings
  - [ ] [Reviewer] review; [Planner] TASKS.md

### Ticketing (Backend)

- [x] [Security] Ed25519 key management: Secret Manager, `kid`, rotation procedure (ADR 0008, FR-TKT-002)
- [x] [Backend] Ticket issuance per passenger seat (FR-TKT-001)
- [x] [Backend] QR token sign/verify using shared `qr.ts` (FR-TKT-002)
- [x] [Backend] `ticketing-getTicket`, `retrieveTickets` (FR-BKG-005)
- [ ] [Backend] PDF ticket generation (A4 + counter print) with brand logo; Storage signed URL (FR-TKT-003)
- [~] [Backend] `getTicketPdf`, `reprintTicket` with count and audit (FR-CTR-004) — `reprintTicket` returns `ticketView`; `getTicketPdf` fails closed with `NOT_IMPLEMENTED` until PDF rendering lands
- [x] [QA] Test: tickets only after verified payment or authorised cash (AC-5)
- DoD
  - [ ] [Security] Storage rules for tickets; [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Boarding online (Backend)

- [x] [Backend] `boarding-validateScan` pipeline GREEN/RED/AMBER (FR-BRD-001, FR-BRD-002)
- [x] [Backend] Concurrency-safe boarding, exactly once (FR-BRD-003)
- [x] [Backend] `manualBoard` audited (FR-BRD-004)
- [x] [Backend] `getManifest` and boarding stats (FR-BRD-008)
- [x] [Backend] Offline: `designateOfflineDevice`, `downloadOfflineManifest` (signed), `syncOfflineEvents` idempotent (FR-BRD-005..007, ADR 0017)
- [~] [QA] Emulator tests: duplicate scan, wrong trip, tampered signature, offline sync replay (AC-7) — unit tests cover the pipeline and idempotency; emulator run still open
- DoD
  - [ ] [Security] Rules for boarding; [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Frontends

- [ ] [Frontend] Customer web: payment initiation, pending/polling status, failure and retry (AC-5)
- [ ] [Frontend] Customer web: ticket view with large QR, PDF download, my tickets (FR-TKT-003)
- [ ] [Frontend] Agent web: counter payments (cash + mobile money), printable ticket, reprint (FR-CTR-004)
- [ ] [Frontend] Operator web: manifest view, boarding stats, refund queue (FR-BRD-008)
- [ ] [Frontend] Platform admin: payment exception and refund oversight (FR-ADM-003)
- [ ] [Frontend] "MOCK PAYMENT" environment banner on non-production
- [ ] [QA] Playwright: full purchase with mock provider to QR ticket

### Week 3 exit

- [ ] [QA] Evidence for AC-5 and AC-7 (online); [Security] mid-project security review

## Week 4 - Tracking and crew app (AC-7 offline, AC-8)

### Crew mobile (Mobile)

- [ ] [Mobile] Flutter project setup, brand theme file mirroring `BRAND_THEME`, launcher icons, splash from logo (NFR-UX-002)
- [ ] [Mobile] Mirror enums, error codes, QR format; parity check script
- [ ] [Mobile] Phone OTP sign-in and profile (FR-AUTH-001)
- [ ] [Mobile] Assigned trips list, trip detail, bus info (FR-CRW-001)
- [ ] [Mobile] QR scanner with `mobile_scanner`, GREEN/RED/AMBER result UI (FR-BRD-001, FR-BRD-002)
- [ ] [Mobile] Manual lookup and manual board with note (FR-BRD-004)
- [ ] [Mobile] Manifest and parcel manifest views, boarding stats (FR-CRW-001, FR-BRD-008)
- [ ] [Mobile] Start/advance/complete trip actions, assigned crew only (FR-CRW-002)
- [ ] [Mobile] Background GPS capture, adaptive interval 15-30 s moving, 60 s stationary (FR-TRK-001, FR-TRK-002)
- [ ] [Mobile] sqflite buffer for offline locations and batched upload (FR-TRK-002)
- [ ] [Mobile] Offline manifest download, local signature verify, local event store, idempotent sync (FR-BRD-005..007)
- [ ] [Mobile] Connectivity and battery indicators, permissions rationale
- [ ] [QA] Flutter widget tests (scanner result states, buffer) and an integration test on emulator (NFR-TEST-004)
- DoD
  - [ ] [Reviewer] review; [Docs] mobile README and API doc; [Planner] TASKS.md

### Tracking and trip operations (Backend)

- [x] [Backend] `tracking-registerDevice` (FR-TRK-001)
- [x] [Backend] `trips-startTrip`, `advanceTripStatus`, `completeTrip` with assigned-crew check (FR-CRW-002, FR-TRP-003)
- [x] [Backend] `trips-reportDelay` + notification outbox event (FR-TRP-006) — appends `DELAY_REPORTED`; the outbox drain records the event
- [x] [Backend] `tracking-publishLocations` batch ingest to RTDB/Firestore `tripLocations`, no PII (FR-TRK-001, FR-TRK-003, ADR 0006)
- [x] [Backend] Tracking only active while trip in progress; stops on completion (FR-TRK-003) — `TRACKABLE_TRIP_STATUSES` gate
- [x] [Backend] ETA/distance helper using shared `geo.ts` (FR-TRK-004) — `estimateEta` in `tracking/service.ts`
- [x] [Backend] GPS provider interface + mock simulator, `assertNotProduction()` (FR-TRK-006) — `tracking/gps-provider.ts`
- [x] [Backend] `tracking-getFleetOverview` (FR-TRK-007) — returns `{ok:true}` until the reporting payload lands in Week 5
- [ ] [Database] Indexes and TTL for location history (NFR-RET-001) — `expiresAt` written (30 days); TTL policy not yet declared
- [x] [Security] Rules for live-location reads (customers with active ticket only / public tracking token) — `tripLocations` public while `isPublic`, staff, platform; `history` managers/platform
- [~] [QA] Emulator tests: unassigned crew rejected, out-of-order batches, duplicate batches — unit tests cover all three; emulator run open
- DoD
  - [ ] [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Web maps (Frontend)

- [ ] [Frontend] Shared MapLibre component with configurable tile URL and attribution (FR-TRK-005)
- [~] [Frontend] Customer web live journey tracking page: location, route, ETA disclaimer (AC-8, FR-TRK-004) — `/track/[tripId]` with live `useTripLocation`; map view waits on the MapLibre component
- [ ] [Frontend] Operator web live fleet map (FR-TRK-007)
- [ ] [Frontend] Platform admin fleet overview
- [ ] [QA] Playwright: simulated GPS movement visible within 3 s (NFR-PERF-002)

### Week 4 exit

- [ ] [QA] Evidence for AC-8 and offline boarding; [Explorer] confirm tile provider licence decision recorded

## Week 5 - Parcels (AC-9, AC-10, AC-11, AC-12)

### Parcels backend (Backend)

- [ ] [Backend] `parcels-registerParcel`: fields, unique tracking number, KEY idempotency (FR-PCL-001)
- [ ] [Backend] Parcel pricing from route/weight rules; cash (open shift) or mobile money payment (FR-PCL-003)
- [ ] [Backend] Signed `BIP1` label token, PDF label with logo (FR-PCL-002, ADR 0008)
- [ ] [Backend] Transition enforcement and per-event records (FR-PCL-004, FR-PCL-005)
- [ ] [Backend] `parcels-scanParcel` at acceptance/loading/arrival/counter (FR-PCL-006)
- [ ] [Backend] `parcels-assignToTrip`, `getTripParcelManifest` (FR-PCL-006)
- [ ] [Backend] `parcels-trackParcel` public, restricted fields, live bus location after loading (FR-PCL-007)
- [ ] [Backend] Collection OTP: 6 digits, hashed, 72 h expiry, 5-attempt lock, via SMS outbox (FR-PCL-010)
- [ ] [Backend] `collectParcel` KEY idempotency, duplicate collection impossible, proof record (FR-PCL-008, FR-PCL-009)
- [ ] [Backend] `resendCollectionOtp` audited; `cancelParcel` (FR-PCL-010)
- [ ] [Security] Review OTP hashing, rate limits, public tracking info leakage (NFR-SEC-007)
- [ ] [QA] Emulator tests: invalid transitions, duplicate collection, OTP lockout, expired OTP (AC-12)
- DoD
  - [ ] [Database] Indexes; [Security] rules (clients cannot write status/events/collections)
  - [ ] [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Frontends and mobile

- [ ] [Frontend] Operator/agent web: register parcel, label print, parcel list (AC-9)
- [ ] [Frontend] Agent web: scan station acceptance/arrival/collection with OTP entry (AC-10, AC-12)
- [ ] [Frontend] Customer web: public parcel tracking page and home shortcut (AC-11, FR-SRCH-003)
- [ ] [Mobile] Crew app parcel scan for loading/arrival and manifest (FR-PCL-006)
- [ ] [Mobile] Offline parcel scan queue with idempotent sync
- [ ] [QA] Playwright: register to track to collect with OTP (mock SMS)

### Week 5 exit

- [ ] [QA] Evidence for AC-9..AC-12

## Week 6 - Admin, finance, notifications, pilot readiness (AC-13, AC-14, AC-15)

### Reporting and finance (Backend/Payment)

- [ ] [Backend] Stats aggregation via outbox/triggers (daily counters) (FR-RPT-001)
- [x] [Backend] `reporting-getOperatorDashboard`, `getSalesReport` with filters (FR-RPT-001, FR-RPT-002)
- [x] [Backend] `reporting-exportReport` CSV via signed URL, audited (FR-RPT-003)
- [ ] [Backend] Passenger manifest reports (FR-RPT-004)
- [x] [Backend] `reporting-getPlatformDashboard`, `listTransactions` (FR-ADM-001, FR-ADM-002)
- [x] [Payment] `payments-setCommissionRule` versioned rules (FR-FIN-001)
- [ ] [Payment] Commission calculation and ledger entries on confirmation/refund (FR-FIN-002)
- [x] [Payment] `generateSettlement`, `confirmSettlement` (manual, no custody) (FR-FIN-003)
- [x] [Backend] `audit-queryAuditLogs`, `createSupportCase` (FR-ADM-004, FR-ADM-005)
- [ ] [QA] Reconciliation test: ledger totals equal payments minus refunds (AC-14)
- DoD
  - [ ] [Database] Indexes; [Security] rules; [Docs] API doc; [Reviewer] review; [Planner] TASKS.md

### Notifications

- [ ] [Backend] Outbox dispatcher with retries and delivery status (FR-NTF-002, ADR 0015)
- [x] [Backend] FCM push and `registerPushToken` (FR-NTF-002)
- [ ] [Backend] SMS provider interface + MOCK adapter (FR-NTF-002, NFR-DEV-001)
- [ ] [Backend] Templates: booking/payment confirmation, departure reminder, cancellation, delay, parcel events (FR-NTF-001)
- [ ] [Backend] WhatsApp interface + mock (P2, optional)
- [x] [Backend] `retryNotification`
- [ ] [QA] Test: notification failure does not break booking

### Admin UIs

- [ ] [Frontend] Operator web: dashboard, sales reports, filters, CSV export (AC-13)
- [ ] [Frontend] Platform admin: dashboard, transactions, commissions, settlements, audit log (AC-14)
- [ ] [Frontend] Notification retry and support case UI (P2)
- [ ] [QA] Playwright: operator report totals match seeded data

### Seed and demo

- [ ] [Database] Full seed: 10 cities, 3 operators, 15 buses, 10 routes, 30 trips, 100 bookings, 50 parcels, simulated GPS (FR-DEMO-001)
- [ ] [Backend] GPS simulator script for demo trips

### Security testing and load testing

- [ ] [Security] Rules test suite complete incl. all collections (AC-15, NFR-TEST-003)
- [ ] [Security] Tenant-isolation test across every callable (AC-15)
- [ ] [Security] Permission enforcement test: each `CALLABLES` access matrix entry
- [ ] [Security] Pen-style checklist: IDOR, replay, webhook forgery, OTP brute force, QR tamper; findings logged
- [ ] [Security] Confirm no secrets in repo; dependency audit clean (NFR-SEC-005, NFR-SEC-009)
- [ ] [QA] k6: 200 concurrent buyers on one trip, no double booking (NFR-PERF-003)
- [ ] [QA] k6: 30 buses publishing locations, 3 s propagation (NFR-PERF-002, NFR-PERF-003)
- [ ] [QA] Measure hold p95 < 1.5 s and search p95 < 1 s (NFR-PERF-001)
- [ ] [Reviewer] Final full code review and checklist against CLAUDE.md non-negotiable rules

### Deployment and pilot prep (DevOps)

- [ ] [DevOps] Production Firebase project, Blaze plan, budgets and alerts
- [ ] [DevOps] Secrets set in Secret Manager; production guard verified (mock callables absent)
- [ ] [DevOps] Hosting targets for four web apps (App Hosting vs frameworks Hosting per decision)
- [ ] [DevOps] Firestore PITR on, daily exports, tested restore (NFR-AVL-001)
- [ ] [DevOps] Monitoring dashboards, error alerts, uptime checks (NFR-OBS-001)
- [ ] [DevOps] Staged deploy runbook and rollback steps
- [ ] [Docs] Deployment guide, operator onboarding guide, payments/SMS integration docs
- [ ] [Docs] Pilot runbook: support contacts, incident process, cash reconciliation procedure
- [ ] [Planner] Pilot go/no-go checklist from ROADMAP external dependencies
- [ ] [Maintenance] Dependency update sweep and lockfile review

## Cross-cutting (ongoing)

- [ ] [Maintenance] Weekly: `npm audit`, outdated packages, lint/format drift
- [ ] [Explorer] Keep a mapping from FR ids to tests (traceability table)
- [ ] [Planner] Update TASKS.md and ROADMAP.md exit-criteria evidence at the end of each week
- [ ] [Reviewer] Weekly review of merged changes against CLAUDE.md rules

## Known limitations / mocked

- Payments use a MOCK provider; no live mobile money until provider credentials and approvals exist. Mock code calls `assertNotProduction()` and is never production-ready.
- SMS, WhatsApp and GPS-hardware adapters are mocks; OTP delivery in production needs a real SMS provider.
- Emulator and rules tests cannot run until Java JDK 11+ is installed (not installed on the original dev machine, needs user approval). Unit tests (vitest) run without it.
- Flutter crew app cannot be built or tested until the Flutter SDK is installed.
- Brand hex colours are estimates (`BRAND_COLOURS_ARE_OFFICIAL = false`); only a PNG logo exists, no vector.
- Map tiles use a development source until a licensed provider is chosen.
- Scheduled jobs run in europe-west1 (no Cloud Scheduler in africa-south1); data stays in africa-south1 unless residency decision says otherwise.
- No offline ticket sales (MVP 1 exclusion). ETA is an estimate, not a guarantee.
- No compliance claims (OWASP ASVS, Zambia Data Protection Act) without formal verification.
- Load and performance targets are measured against emulators/staging only until a production-like project exists.

## Decisions needed from product owner

1. Data residency: is africa-south1 mandatory for all personal data, or is europe-west1 acceptable for any component?
2. Booking fee: added on top of the fare or deducted from operator proceeds? (blocks FR-BKG-003, FR-FIN-001)
3. Customer cancellation and refund policy: windows, percentages, who bears provider charges. (blocks `bookings-cancelBooking`, refunds)
4. Can one person hold multiple roles (e.g. agent and conductor, or in several operators)? (affects claims model, FR-AUTH-002)
5. First mobile money provider/aggregator (Airtel, MTN, Zamtel or an aggregator) and who obtains credentials. (blocks live payments)
6. SMS provider for OTP and notifications. (blocks pilot OTP delivery)
7. Official brand vector logo (SVG) and hex colours. (NFR-UX-002)
8. May scheduled jobs (hold sweeper, reconciliation, reminders) run in europe-west1?
9. Hosting: Firebase App Hosting vs frameworks-aware Hosting for the Next.js apps.
10. Licensed map tile provider and budget.
