# Bus-It Roadmap

Six weekly milestones from brief section 25, adapted to the Firebase architecture (ADR 0001). Task-level plan: `/TASKS.md`. Requirement ids: `docs/REQUIREMENTS.md` (AC-1..AC-15 = brief section 28). Six weeks is an aggressive pilot target; live mobile money depends on external approvals (see "External dependencies"). Status as of this document: Week 0 (docs, shared contract, functions skeleton, placeholder rules) is done; Week 1 is in progress.

## Milestones

### Week 1 - Foundation

- Goal and scope: Tenancy, auth, roles and master data. Operator onboarding, employees and claims, cities/stations/routes, fleet and seat layouts, audit, full security rules, first admin UIs, emulator dev environment, CI.
- Deliverables: modules `auth`, `operators`, `tenancy`, `routes`, `fleet`, `audit`; full `firestore.rules`/`storage.rules` with rules tests; `docs/SECURITY.md`; indexes and seed data; platform-admin and operator-web (Week 1 screens); CI pipeline; staging project.
- Dependencies: shared contract and functions skeleton (done); Java JDK for emulators; staging Firebase project (Blaze); MFA decision for privileged staff.
- Exit criteria: AC-1 (FR-TEN-001..004, FR-EMP-001) end to end in emulator; AC-2 master data part (FR-FLT-001..004, FR-RTE-001..003); AC-15 partial (NFR-SEC-001 cross-tenant NOT_FOUND tests, NFR-TEST-003 rules tests green); FR-AUTH-001..005, FR-EMP-002 audited; build, tests, lint pass.
- Risks: Java not installed blocks emulator and rules tests; claims propagation/token revoke subtleties; four parallel workstreams touching shared schemas.

### Week 2 - Booking engine

- Goal and scope: Trip scheduling, seat inventory with transactional holds, online and counter booking (cash), cashier shifts, search, seat map UI.
- Deliverables: modules `trips`, `inventory`, `bookings`, cashier part of `payments`; hold sweeper (europe-west1); operator-web trips/shifts; agent-web; customer-web search, seat map, booking flow (PWA).
- Dependencies: Week 1 routes, fleet and layouts; schedule locks (ADR 0019); booking-fee decision; phone OTP provider (Firebase test numbers in dev); Java for concurrency tests.
- Exit criteria: AC-2 (FR-TRP-001..006), AC-3 (FR-SRCH-*, FR-INV-001/002), AC-4 (FR-INV-002..006, NFR-INT-001; parallel holds test: exactly one wins), AC-6 (FR-CTR-001..004); NFR-PERF-001 smoke on emulator.
- Risks: transaction contention on hot trips; Firestore listener cost; unresolved fee and cancellation policy; bulk-trip overlap logic complexity.

### Week 3 - Payments and ticketing

- Goal and scope: Provider-independent payments with MOCK adapter, webhooks, ledger, refunds, QR and PDF tickets, manifest and online boarding validation, offline manifest endpoints.
- Deliverables: `payments` (core, webhook, reconciliation, refunds, exceptions), `ticketing`, `boarding`; Ed25519 key management; provider adapter skeletons and integration doc; customer ticket view; counter printing; manifests.
- Dependencies: Week 2 bookings and holds; mobile money provider spec (not credentials) for adapter design; Secret Manager; refund policy decision.
- Exit criteria: AC-5 (FR-PAY-001..010, FR-TKT-001..003); AC-7 online (FR-BRD-001..004, FR-BRD-008); duplicate/delayed/mismatch webhook tests pass (NFR-TEST-002); mock blocked in production (FR-PAY-002); FR-FIN-002 ledger append-only.
- Risks: provider API unknown until onboarding; webhook ordering and late confirmation; PDF generation in Functions memory/cold start; key rotation design.

### Week 4 - Tracking and crew app

- Goal and scope: Flutter crew app (trips, scanner, manifest, trip actions), GPS capture and offline buffering, live customer map, offline boarding.
- Deliverables: `apps/crew-mobile`; `tracking` module and trip-operation callables; MapLibre components; live fleet map in operator-web and platform-admin; offline manifest and sync (ADR 0017).
- Dependencies: Flutter SDK; Android devices with GPS/camera; Week 3 boarding and manifest; licensed tile provider (dev tiles acceptable until pilot); Firebase App Check for Android.
- Exit criteria: AC-7 incl. offline (FR-BRD-005..007); AC-8 (FR-TRK-001..007, FR-CRW-001/002); location propagation under 3 s (NFR-PERF-002); Flutter tests pass.
- Risks: background location restrictions on Android OEMs; first Flutter work in the project (SDK, mirrored enums drift); battery and data cost; offline conflict handling.

### Week 5 - Parcels

- Goal and scope: Parcel registration, QR labels, scan-driven state machine, trip parcel manifests, public tracking, OTP collection with proof.
- Deliverables: `parcels` module; label PDF; web and mobile scan flows; public tracking page; SMS OTP via provider interface.
- Dependencies: Week 3 payments/ledger and cashier shifts; Week 4 crew app and live location; SMS provider (mock in dev); parcel pricing rules.
- Exit criteria: AC-9 (FR-PCL-001..003), AC-10 (FR-PCL-004..006), AC-11 (FR-PCL-007), AC-12 (FR-PCL-008..010; duplicate collection impossible, OTP lockout tests).
- Risks: SMS delivery in Zambia; public tracking data leakage; parcel pricing undefined; scope creep from parcel exceptions (damaged/lost).

### Week 6 - Admin and pilot readiness

- Goal and scope: Dashboards, reports and CSV, commissions and settlements, notifications, seed data, security and load testing, deployment docs, pilot preparation.
- Deliverables: `reporting`, `audit` queries, `notifications` (FCM, SMS and WhatsApp interfaces, retries), operator and platform dashboards, full demo seed, full rules/tenant tests, k6 suites, deployment and runbook docs, production project setup.
- Dependencies: all prior modules; commission and fee decisions; SMS provider; production Firebase project; hosting decision.
- Exit criteria: AC-13 (FR-RPT-001..004), AC-14 (FR-ADM-001..005, FR-FIN-001..003, ledger reconciliation test), AC-15 (NFR-SEC-001..010, NFR-TEST-001..004), NFR-PERF-003 (200 concurrent buyers, 30 buses), NFR-AVL-001 (PITR, restore tested), FR-DEMO-001, FR-NTF-001/002; all AC-1..AC-15 evidence recorded.
- Risks: compressed integration and testing window; report query/index cost; load test needs staging at production-like scale; findings from security review spill over.

## Module dependency graph

```mermaid
graph TD
  shared[packages/shared] --> lib[functions lib: withAuth, audit, idempotency]
  lib --> auth
  auth --> tenancy
  tenancy --> operators
  operators --> routes
  operators --> fleet
  routes --> trips
  fleet --> trips
  trips --> inventory
  inventory --> bookings
  bookings --> payments
  payments --> ticketing
  ticketing --> boarding
  trips --> tracking
  boarding --> crewapp[crew-mobile]
  tracking --> crewapp
  tracking --> livemap[live map web]
  bookings --> parcels
  payments --> parcels
  tracking --> parcels
  payments --> reporting
  bookings --> reporting
  parcels --> reporting
  payments --> notifications
  parcels --> notifications
  audit --> reporting
  rules[Firestore/Storage rules] -. gates .-> inventory
  rules -. gates .-> payments
  indexes[Indexes + seed] -. supports .-> trips
```

## Critical path

shared contract (done) -> functions skeleton (done) -> auth/claims/tenancy -> operators -> routes + fleet -> trips and schedule locks -> inventory holds (AC-4) -> bookings -> payments core, webhook and mock provider -> ticketing (QR keys) -> boarding -> crew app (offline boarding, GPS) -> parcels -> reporting/commissions -> security and load testing -> pilot.

Parallel tracks with float: UIs (follow backend by a few days), rules/rules tests (must close by Week 3 and finish by Week 6), notifications, seed data. Environment prerequisites (Java, staging project, Flutter SDK) are zero-float gates for their weeks: Java before Week 1 exit, Flutter before Week 4 start.

## External dependencies blocking a production pilot

| Dependency                                                                     | Needed by                        | Blocks                                                              | Fallback until available                                  |
| ------------------------------------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------- |
| Mobile money provider/aggregator credentials, sandbox, webhook spec, approvals | Week 3 (sandbox), pilot (live)   | Live online payments, parcel mobile payments                        | MOCK provider (never production); cash counter sales only |
| SMS provider (OTP, booking refs, parcel OTP)                                   | Week 2 (OTP), pilot              | Customer sign-in and parcel collection in production                | Firebase test numbers, mock SMS in dev                    |
| Licensed map tile provider                                                     | Week 4, pilot                    | Live tracking in production (licence compliance)                    | Dev tiles only                                            |
| Firebase project on Blaze plan (staging and production)                        | Week 1 (staging)                 | Functions 2nd gen, Identity Platform, Secret Manager, africa-south1 | Emulators                                                 |
| Java JDK 11+                                                                   | Week 1                           | Emulator, concurrency and rules tests                               | Unit tests only                                           |
| Flutter SDK and Android test devices                                           | Week 4                           | Crew app                                                            | None                                                      |
| Official brand assets: vector logo and hex colours                             | Pilot                            | Print-quality tickets/labels, final theme                           | Current PNG and estimated tokens                          |
| Data-residency decision                                                        | Week 1 design, before production | Region of Firestore/Storage/Functions and scheduled jobs            | africa-south1 assumed; jobs in europe-west1               |
| Legal/compliance review (Data Protection Act, terms, refund policy)            | Pilot                            | Go-live                                                             | None                                                      |

## Top schedule risks

1. Mobile money provider onboarding and credentials take longer than six weeks; mitigated by provider interface and mock, but the pilot cannot take live online payments.
2. Java not installed: emulator-dependent tests (concurrency, rules, webhooks) are the core of AC-4 and AC-15 and cannot be validated.
3. Week 1 parallelism: four workstreams share the schema; late shared-contract changes cascade into functions, web and Flutter.
4. Crew app (Flutter, background GPS, offline sync) is the largest single technical risk and starts only in Week 4 with no prior Flutter setup.
5. Open product decisions (booking fee, refund policy, roles, residency) block bookings, refunds and ledger logic in Weeks 2-3.

## Decision log pointers

Open product-owner questions are listed in `/TASKS.md` under "Decisions needed from product owner".
