# Bus-It MVP 1 Requirements

Source: `docs/MASTER_PROMPT.md` (section numbers in **Src**). Acceptance criteria AC-1..AC-15 are brief §28. **Wk** = roadmap week (§25). **Pri** = P0/P1/P2 (§ Development priorities). Stack per the Firebase override (ADR 0001). Callable names refer to `docs/API_SPECIFICATION.md`.

## Acceptance criteria

| AC    | Criterion                                            | Covered by                          |
| ----- | ---------------------------------------------------- | ----------------------------------- |
| AC-1  | Admin can onboard an operator                        | FR-TEN-001..004, FR-EMP-001         |
| AC-2  | Operator can register buses and schedule trips       | FR-FLT-_, FR-RTE-_, FR-TRP-001..006 |
| AC-3  | Customers can search trips and select seats          | FR-SRCH-*, FR-INV-001, FR-INV-002   |
| AC-4  | Concurrent customers cannot buy the same seat        | FR-INV-002..006, NFR-INT-001        |
| AC-5  | Verified payments generate QR tickets                | FR-PAY-001..008, FR-TKT-001..003    |
| AC-6  | Counter agents sell from the same inventory          | FR-CTR-001..004                     |
| AC-7  | Conductors validate tickets and record boarding      | FR-BRD-001..008                     |
| AC-8  | Customers track active journeys                      | FR-TRK-001..007                     |
| AC-9  | Operators register and label parcels                 | FR-PCL-001..003                     |
| AC-10 | Parcel movements recorded via QR scans               | FR-PCL-004..006                     |
| AC-11 | Customers track parcels                              | FR-PCL-007                          |
| AC-12 | Recipients collect parcels via verified release      | FR-PCL-008..010                     |
| AC-13 | Operators view sales and passenger reports           | FR-RPT-001..004                     |
| AC-14 | Platform admins monitor transactions and commissions | FR-ADM-001..005, FR-FIN-*           |
| AC-15 | Tenant isolation and security tests pass             | NFR-SEC-_, NFR-TEST-_               |

## Functional requirements

### Auth, roles, tenancy (Wk 1, P0)

| ID          | Requirement                                                                                                                                                                               | Src   | AC    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----- |
| FR-AUTH-001 | Customers and crew sign in with phone OTP; office staff with email+password; platform roles, OPERATOR_ADMIN and OPERATOR_MANAGER additionally with TOTP MFA, enforced server-side.        | 5, 22 | 15    |
| FR-AUTH-002 | Roles and `operatorId` are stored only in custom claims set by backend functions; clients cannot change them.                                                                             | 4, 5  | 15    |
| FR-AUTH-003 | Granular permissions: role defaults plus per-user grants/revokes; platform-only permissions can never be granted to operator roles.                                                       | 5     | 15    |
| FR-AUTH-004 | Deactivating a user takes effect on their next request (claims version + user status check) and revokes sessions.                                                                         | 5, 22 | 15    |
| FR-AUTH-005 | `auth-getMyProfile` returns role, operator, effective permissions and MFA state.                                                                                                          | 5     | —     |
| FR-TEN-001  | Platform admin creates an operator with an initial admin (`operators-createOperator`).                                                                                                    | 17    | 1     |
| FR-TEN-002  | Prospective operators may apply (`operators-submitApplication`); platform admin approves (`operators-approveOperator`).                                                                   | 17    | 1     |
| FR-TEN-003  | Platform admin suspends/reactivates operators; suspended operators cannot sell, schedule or board.                                                                                        | 17    | 1     |
| FR-TEN-004  | Every tenant-owned record carries `operatorId`; the tenant is always derived from the caller's claims; platform cross-tenant actions require explicit `targetOperatorId` and are audited. | 4     | 1, 15 |
| FR-EMP-001  | Operator admins invite, update, deactivate and reactivate employees and assign only roles they are allowed to assign.                                                                     | 5, 7  | 1     |
| FR-EMP-002  | Privileged operations (role changes, deactivation, cross-tenant actions, refunds, overrides) write audit logs.                                                                            | 5, 22 | 15    |

### Fleet, stations, routes (Wk 1, P0)

| ID         | Requirement                                                                                                                                                                         | Src   | AC  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --- |
| FR-FLT-001 | Register buses with registration number (globally unique), fleet number (unique per operator), make/model, capacity, layout, bus type, amenities, status, default driver/conductor. | 7     | 2   |
| FR-FLT-002 | Seat layouts support 2×2, 2×3, custom grids, aisles, driver position, doors, toilets, emergency exits and up to 2 decks; validated server-side.                                     | 8     | 2   |
| FR-FLT-003 | Layouts used by any trip are immutable; edits create a new version. Bus capacity is derived from the layout.                                                                        | 8     | 2   |
| FR-FLT-004 | Bus status changes out of ACTIVE are blocked while future non-cancelled trips use the bus.                                                                                          | 7     | 2   |
| FR-RTE-001 | Platform maintains cities; operators and platform maintain stations (shared termini or operator-owned) with coordinates.                                                            | 7, 26 | 2   |
| FR-RTE-002 | Routes have origin, destination, ordered intermediate stops with boarding/alighting flags, offsets, distance, duration and a fare matrix (origin→destination fare mandatory).       | 7     | 2   |
| FR-RTE-003 | Route edits never change fares or stops of already-scheduled trips (trip snapshot).                                                                                                 | 7, 8  | 2   |

### Trips and search (Wk 2, P0)

| ID          | Requirement                                                                                                                                                                                    | Src   | AC  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --- |
| FR-TRP-001  | Schedule trips (single and bulk up to 31 dates) with bus, crew, departure, ETA, price snapshot, booking open/close times.                                                                      | 7     | 2   |
| FR-TRP-002  | Prevent overlapping assignments of the same bus or crew member (incl. turnaround).                                                                                                             | 7     | 2   |
| FR-TRP-003  | Trip statuses DRAFT→SCHEDULED→BOARDING→DEPARTED→IN_TRANSIT→ARRIVED→COMPLETED, CANCELLED; only valid transitions allowed.                                                                       | 7     | 2   |
| FR-TRP-004  | Publishing a trip materialises its seat inventory from the bus layout.                                                                                                                         | 8     | 2   |
| FR-TRP-005  | Cancelling a trip cancels tickets, releases holds, triggers refunds and notifications.                                                                                                         | 9, 19 | 2   |
| FR-TRP-006  | Delays can be reported and notify booked passengers.                                                                                                                                           | 19    | —   |
| FR-SRCH-001 | Public search by from/to town, date (Africa/Lusaka), passengers across all operators; results show operator name/logo, times, stations, available seats, price, duration, bus type, amenities. | 6     | 3   |
| FR-SRCH-002 | Filter by price, departure time and operator; sort by departure, price, duration.                                                                                                              | 6     | 3   |
| FR-SRCH-003 | Home shows popular routes and operators, shortcuts to track parcel and my tickets.                                                                                                             | 6     | —   |

### Inventory and booking (Wk 2, P0)

| ID         | Requirement                                                                                                                        | Src   | AC   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----- | ---- |
| FR-INV-001 | Real-time seat map (AVAILABLE/HELD/BOOKED/BLOCKED) via Firestore listeners.                                                        | 8     | 3    |
| FR-INV-002 | Selecting seats creates an all-or-nothing 10-minute hold inside a transaction.                                                     | 8     | 3, 4 |
| FR-INV-003 | Expired holds are treated as available inside transactions and released by a sweeper.                                              | 8     | 4    |
| FR-INV-004 | A seat can be BOOKED by at most one booking; confirmation requires the seat still carry the booking's holdId.                      | 8     | 4    |
| FR-INV-005 | Limits: 6 seats per booking, 2 active holds per user; holds extend at most once on payment initiation, capped at 15 minutes total. | 8     | 4    |
| FR-INV-006 | Operators can block/unblock seats (audited).                                                                                       | 8     | —    |
| FR-BKG-001 | Online flow: search → bus → boarding/alighting points → seats → passengers → review → payment method → pay → QR ticket.            | 6     | 3, 5 |
| FR-BKG-002 | Guest checkout with phone OTP (no profile required); contact phone must equal the verified phone.                                  | 6     | 5    |
| FR-BKG-003 | Price computed server-side from the trip fare snapshot for the chosen stop pair plus booking fee; client prices are never trusted. | 8, 9  | 5    |
| FR-BKG-004 | Whole-trip seat reservation (no segment resale).                                                                                   | 8, 27 | —    |
| FR-BKG-005 | Retrieve bookings/tickets by booking reference + verified phone.                                                                   | 10    | 5    |

### Counter sales and cashier (Wk 2, P0)

| ID         | Requirement                                                                                                                      | Src    | AC    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| FR-CTR-001 | Counter agents search trips, select seats, enter passengers, take cash or initiate mobile money using the same inventory engine. | 15     | 6     |
| FR-CTR-002 | Cash sales require an open cashier shift; one open shift per agent.                                                              | 15     | 6     |
| FR-CTR-003 | Close shift with declared cash; system computes expected cash and variance; managers reconcile.                                  | 15     | 6, 13 |
| FR-CTR-004 | Print tickets; reprints need permission and are counted and audited.                                                             | 10, 15 | 6     |
| FR-CTR-005 | Counter sales require connectivity (no offline sales in MVP 1).                                                                  | 15, 27 | —     |

### Payments (Wk 3, P0)

| ID         | Requirement                                                                                                           | Src   | AC    |
| ---------- | --------------------------------------------------------------------------------------------------------------------- | ----- | ----- |
| FR-PAY-001 | Provider-independent interface; mock provider for dev/test; adapters for Airtel, MTN, Zamtel, cards later.            | 9     | 5     |
| FR-PAY-002 | The mock provider and dev-only callables cannot run in production (environment guard, fail closed).                   | 9, 29 | 5, 15 |
| FR-PAY-003 | Unique payment references; client idempotency keys on initiation.                                                     | 9     | 5     |
| FR-PAY-004 | Webhooks verified by HMAC signature and timestamp; duplicates detected by provider event id.                          | 9     | 5     |
| FR-PAY-005 | Tickets issued only on verified provider confirmation (webhook or server status query) or authorised counter cash.    | 9     | 5     |
| FR-PAY-006 | Amount/currency mismatch never confirms a booking; it raises an exception.                                            | 9, 24 | 5     |
| FR-PAY-007 | Delayed confirmation after hold expiry → PAYMENT_EXCEPTION → refund or staff rebook.                                  | 8, 9  | 5     |
| FR-PAY-008 | Status enquiry, scheduled reconciliation of PENDING payments, refund request/approval workflow.                       | 9     | 5, 14 |
| FR-PAY-009 | Payment statuses INITIATED, PENDING, SUCCESSFUL, FAILED, EXPIRED, REFUND_PENDING, REFUNDED with enforced transitions. | 9     | 5     |
| FR-PAY-010 | Never store PAN, CVV or mobile money PINs; cards via hosted pages.                                                    | 22    | 15    |

### Ticketing (Wk 3, P0)

| ID         | Requirement                                                                                                      | Src    | AC   |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ------ | ---- |
| FR-TKT-001 | One ticket per passenger seat with all §10 fields; statuses ISSUED, BOARDED, USED, CANCELLED, REFUNDED, EXPIRED. | 10     | 5    |
| FR-TKT-002 | QR contains an Ed25519-signed opaque token (ticket id, trip id, kid, issued-at), no PII; keys rotatable.         | 10, 22 | 5, 7 |
| FR-TKT-003 | Mobile ticket view (large QR), PDF ticket, printable counter ticket, SMS booking reference.                      | 10     | 5    |

### Boarding (Wk 3–4; online P0, offline P1)

| ID         | Requirement                                                                                                                                           | Src    | AC    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| FR-BRD-001 | Scan validates signature → ticket → trip → payment/ticket status → boarding point → already boarded, then records the event and updates the manifest. | 11     | 7     |
| FR-BRD-002 | Results GREEN (valid), RED (invalid/cancelled/used/wrong trip), AMBER (manual verification).                                                          | 11     | 7     |
| FR-BRD-003 | Concurrent duplicate scans board a ticket exactly once.                                                                                               | 11     | 7     |
| FR-BRD-004 | Manual lookup and authorised manual boarding with note (audited).                                                                                     | 11, 12 | 7     |
| FR-BRD-005 | One designated offline device per trip downloads a signed manifest before departure.                                                                  | 11     | 7     |
| FR-BRD-006 | Offline validation and local event storage; later sync is idempotent.                                                                                 | 11     | 7     |
| FR-BRD-007 | Offline results are marked and sync conflicts flagged.                                                                                                | 11     | 7     |
| FR-BRD-008 | Manifest and boarding stats visible to crew and operator.                                                                                             | 12, 16 | 7, 13 |

### Crew app and tracking (Wk 4, P0)

| ID         | Requirement                                                                                                                                                        | Src    | AC    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ----- |
| FR-CRW-001 | Crew see assigned trips, bus details, manifest, parcel manifest, boarding stats, connectivity and sync status.                                                     | 12     | 7, 8  |
| FR-CRW-002 | Only assigned crew can start/advance/complete a trip; drivers need no interaction while driving.                                                                   | 12, 13 | 8     |
| FR-TRK-001 | Capture lat, lng, speed, heading, accuracy, timestamp, trip, device, battery.                                                                                      | 13     | 8     |
| FR-TRK-002 | Interval moving 15–30 s, stationary 60 s; offline buffering and later upload.                                                                                      | 13     | 8     |
| FR-TRK-003 | Tracking starts only when assigned crew start the trip and stops on completion.                                                                                    | 13     | 8     |
| FR-TRK-004 | Customer view: current/last location, origin/destination, route, ETA (not guaranteed), distance remaining, status, last updated, stale warning, real-time updates. | 13     | 8     |
| FR-TRK-005 | MapLibre with a licensed tile provider in production.                                                                                                              | 13     | 8     |
| FR-TRK-006 | GPS provider interface for future hardware/Traccar.                                                                                                                | 13     | —     |
| FR-TRK-007 | Operators and platform see a live fleet overview.                                                                                                                  | 16, 17 | 8, 14 |

### Parcels (Wk 5, P0)

| ID         | Requirement                                                                                                     | Src    | AC  |
| ---------- | --------------------------------------------------------------------------------------------------------------- | ------ | --- |
| FR-PCL-001 | Register parcels with all §14 fields; unique tracking number.                                                   | 14     | 9   |
| FR-PCL-002 | Printable QR label (signed `BIP1` token) that identifies but never authorises release.                          | 14     | 9   |
| FR-PCL-003 | Parcel payment by cash (open shift) or mobile money through the payments module.                                | 14, 15 | 9   |
| FR-PCL-004 | Enforce the parcel transition table; invalid transitions rejected.                                              | 14     | 10  |
| FR-PCL-005 | Every transition is a separate event with previous/new status, time, location, employee, operator, trip, notes. | 14     | 10  |
| FR-PCL-006 | Scans at acceptance, loading, arrival, transfer to counter, collection; trip parcel manifest.                   | 14     | 10  |
| FR-PCL-007 | Public tracking by reference with restricted info, live bus location once loaded.                               | 14     | 11  |
| FR-PCL-008 | Collection requires OTP to recipient + employee confirmation + proof (name, time, optional signature).          | 14     | 12  |
| FR-PCL-009 | Duplicate collection is impossible.                                                                             | 14     | 12  |
| FR-PCL-010 | OTP: 6 digits, hashed at rest, expires in 72 h, locks after 5 attempts, resend audited.                         | 14, 22 | 12  |

### Reporting, admin, finance, notifications (Wk 6; commissions P1, WhatsApp P2)

| ID         | Requirement                                                                                                                                                                                                          | Src | AC     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------ |
| FR-RPT-001 | Operator dashboard: today's departures, active buses, tickets sold, seats available, occupancy, ticket/parcel revenue, cash vs digital, pending payments, boarding progress, parcels in transit/awaiting collection. | 16  | 13     |
| FR-RPT-002 | Reports filterable by date, route, bus, trip, agent, payment method, channel.                                                                                                                                        | 16  | 13     |
| FR-RPT-003 | CSV export via signed URL.                                                                                                                                                                                           | 16  | 13     |
| FR-RPT-004 | Passenger manifest reports per trip.                                                                                                                                                                                 | 16  | 13     |
| FR-ADM-001 | Platform dashboard KPIs: operators, buses, active trips, tickets sold, GBV, commission revenue, parcel volumes, payment success rate, failed transactions.                                                           | 17  | 14     |
| FR-ADM-002 | Platform-wide transaction, trip, fleet and parcel monitoring.                                                                                                                                                        | 17  | 14     |
| FR-ADM-003 | Refund oversight and payment exception resolution.                                                                                                                                                                   | 17  | 14     |
| FR-ADM-004 | Audit log review with filters.                                                                                                                                                                                       | 17  | 14, 15 |
| FR-ADM-005 | Support cases (P2).                                                                                                                                                                                                  | 17  | —      |
| FR-FIN-001 | Per-operator versioned commission rules: percentage, fixed booking fee, parcel commission, exemptions.                                                                                                               | 18  | 14     |
| FR-FIN-002 | Record gross, commission, provider charges, refunds and net as separate append-only ledger entries.                                                                                                                  | 18  | 14     |
| FR-FIN-003 | Settlement statements and manual settlement confirmation; no wallets or custody of funds.                                                                                                                            | 18  | 14     |
| FR-NTF-001 | Event-driven notifications for booking/payment confirmation, departure reminders, cancellation, delays, parcel acceptance/dispatch/arrival, collection OTP, collection confirmation.                                 | 19  | —      |
| FR-NTF-002 | FCM push; SMS and WhatsApp behind provider interfaces with mocks; retries and delivery status tracking.                                                                                                              | 19  | —      |

### Demo data (Wk 6)

| ID          | Requirement                                                                                                                                                                                          | Src |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-DEMO-001 | Seed script: 10 cities, 3 fictional operators, 15 buses, multiple layouts, 10 routes, 30 trips, 100 bookings, 50 parcels, simulated GPS, successful and failed (mock) payments; synthetic data only. | 26  |

## Non-functional requirements

| ID           | Requirement                                                                                                                                                                                                                                                                                                                            | Src         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| NFR-INT-001  | Seat inventory, bookings, payments, tickets, boarding and parcel collection changes are transactional; no double booking or double collection under concurrency.                                                                                                                                                                       | 8, 11, 14   |
| NFR-INT-002  | Financial records and audit events are append-only: never updated, deleted or TTL'd.                                                                                                                                                                                                                                                   | 9, 20       |
| NFR-INT-003  | Referential integrity and uniqueness enforced in backend transactions (`uniqueKeys`).                                                                                                                                                                                                                                                  | 20          |
| NFR-INT-004  | All money integer ngwee; currency ZMW.                                                                                                                                                                                                                                                                                                 | 9           |
| NFR-INT-005  | UTC storage, Africa/Lusaka display.                                                                                                                                                                                                                                                                                                    | 20          |
| NFR-SEC-001  | Tenant isolation at API (claims-derived tenant), service (assertCanAccessTenant) and database (rules) levels.                                                                                                                                                                                                                          | 4           |
| NFR-SEC-002  | RBAC with permission checks on every callable; MFA for privileged staff.                                                                                                                                                                                                                                                               | 5, 22       |
| NFR-SEC-003  | Strict input validation (unknown fields rejected) on every callable.                                                                                                                                                                                                                                                                   | 22          |
| NFR-SEC-004  | App Check on all callables; rate limiting for public endpoints and OTP.                                                                                                                                                                                                                                                                | 22          |
| NFR-SEC-005  | Secrets only in Secret Manager; none in code or committed files.                                                                                                                                                                                                                                                                       | 22, 29      |
| NFR-SEC-006  | Signed webhooks with replay window; signed QR tokens with key rotation.                                                                                                                                                                                                                                                                | 22          |
| NFR-SEC-007  | PII minimisation (QR, seat docs, public tracking, logs redacted).                                                                                                                                                                                                                                                                      | 10, 14, 22  |
| NFR-SEC-008  | Audit logging of privileged operations, mirrored to a retention-locked log bucket.                                                                                                                                                                                                                                                     | 5, 22       |
| NFR-SEC-009  | Dependency scanning (npm audit / Dependabot) in CI.                                                                                                                                                                                                                                                                                    | 22          |
| NFR-SEC-010  | No compliance claims (ASVS, Data Protection Act) without formal verification.                                                                                                                                                                                                                                                          | 22          |
| NFR-PERF-001 | Seat hold p95 < 1.5 s and search p95 < 1 s from Lusaka on 3G-class networks (warm instances).                                                                                                                                                                                                                                          | 23          |
| NFR-PERF-002 | Seat map and bus location updates reach clients within 3 s of the write.                                                                                                                                                                                                                                                               | 8, 13       |
| NFR-PERF-003 | Pilot load: 200 concurrent buyers on one trip, 30 buses tracking concurrently (k6).                                                                                                                                                                                                                                                    | 24          |
| NFR-AVL-001  | Firestore PITR enabled and daily exports; documented restore procedure.                                                                                                                                                                                                                                                                | 22          |
| NFR-OBS-001  | Structured logs with correlationId on every request; errors return correlationId.                                                                                                                                                                                                                                                      | 21          |
| NFR-UX-001   | Mobile-first, low-bandwidth, accessible (WCAG 2.1 AA target), skeleton loaders, empty/error/offline states; no placeholder UIs for completed features.                                                                                                                                                                                 | 23          |
| NFR-UX-002   | Bus-It branding (logo + palette) in all apps, tickets and labels; app name configurable.                                                                                                                                                                                                                                               | 1, ADR 0018 |
| NFR-MNT-001  | Modular monolith with extractable modules; shared contract package; ADRs for decisions.                                                                                                                                                                                                                                                | 2, 3        |
| NFR-RET-001  | Configurable retention via TTL for operational data (holds, idempotency, outbox, location history, OTPs).                                                                                                                                                                                                                              | 20          |
| NFR-TEST-001 | Unit tests: money, transitions, permissions, services (no Firebase).                                                                                                                                                                                                                                                                   | 24          |
| NFR-TEST-002 | Emulator integration/concurrency tests: concurrent holds, double booking, expired holds, duplicate/delayed webhooks, amount mismatch, unauthorised tenant access, QR signature, duplicate and wrong-trip scans, offline sync, GPS sync, invalid parcel transitions, duplicate collection, commission, refunds, permission enforcement. | 24          |
| NFR-TEST-003 | Firestore rules tests for read isolation and write denial.                                                                                                                                                                                                                                                                             | 24          |
| NFR-TEST-004 | Playwright e2e for web apps, Flutter widget/integration tests, k6 load tests.                                                                                                                                                                                                                                                          | 24          |
| NFR-DEV-001  | Mock integrations are never marked production-ready.                                                                                                                                                                                                                                                                                   | 29          |
