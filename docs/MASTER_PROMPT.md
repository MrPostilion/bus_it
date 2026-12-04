# Bus-It — MVP 1 Master Prompt (source requirements)

> Saved verbatim from the product owner's brief on 2026-12-04.
>
> **Stack override (product owner, 2026-12-04): "using Firebase for everything for now".**
> Where this brief names Go, PostgreSQL/PostGIS, Redis, Docker, WebSockets, OpenTelemetry/Prometheus, the Firebase decision takes precedence. See `docs/adr/` for how each requirement is met on Firebase. All functional, security and integrity requirements still apply.

---

# MASTER DEVELOPMENT PROMPT — BUS TICKETING & LOGISTICS PLATFORM (MVP 1)

## 1. Project objective

Act as a senior software architect, full-stack engineer, database engineer, UI/UX designer and security engineer.

Build a secure, scalable, multi-tenant transport marketplace for Zambia that enables multiple independent bus operators to sell tickets, manage trips, track buses and provide parcel delivery services through a centralised platform.

The platform must support:

- Online bus ticket purchases.
- Physical ticket counter sales.
- Real-time seat availability.
- Digital QR tickets.
- Passenger boarding verification.
- Live bus GPS tracking.
- Parcel registration and tracking.
- QR-based parcel identification.
- Mobile money payments.
- Centralised platform administration.

Use open-source technologies wherever practical. The architecture must be modular, enterprise-ready and capable of supporting future expansion across Africa.

Use a configurable application name until the final brand is selected.

## 2. Technology stack (original — superseded by Firebase override above)

### Frontend
- Next.js with TypeScript. Tailwind CSS. shadcn/ui. Responsive PWA. TanStack Query. React Hook Form and Zod. MapLibre GL JS.

### Mobile applications
Flutter and Dart for the driver and conductor application. Android first, future iOS. Riverpod, Dio, SQLite for offline storage, Mobile Scanner for QR scanning, Geolocator for GPS, native background location services.

### Backend (original)
Go (Chi or Gin), REST APIs, OpenAPI 3.1, WebSockets, slog, background workers.

### Infrastructure (original)
PostgreSQL, PostGIS, Redis, Firebase Authentication, Firebase Cloud Messaging, Cloudflare R2/S3, Docker/Compose, GitHub Actions, OpenTelemetry, Prometheus/Grafana.

Use a modular monolith for MVP 1 rather than introducing unnecessary microservices. Design module boundaries so individual services can be extracted later.

## 3. Application structure

1. Customer booking PWA.
2. Bus operator web portal.
3. Ticket counter and parcel agent portal.
4. Driver and conductor mobile application.
5. Central platform administration portal.

All applications must communicate through secured backend APIs.

Backend modules: auth, tenancy, operators, fleet, routes, trips, inventory, bookings, ticketing, payments, boarding, tracking, parcels, notifications, reporting, audit.

## 4. Multi-tenant architecture

Every bus operator must operate as an independent tenant with its own employees, buses, routes, schedules, tickets, passengers, parcels, sales records, reports, payment transactions, commission configuration.

Enforce tenant isolation at the API, service and database levels. Never trust a tenant ID supplied by a client without validating the authenticated user's permissions. Customers must be able to search and purchase tickets across multiple operators.

## 5. User roles and permissions

Platform Super Administrator, Platform Support Officer, Operator Administrator, Operator Manager, Ticket Sales Agent, Parcel Agent, Driver, Conductor, Customer.

Support granular permissions, employee activation and deactivation, and audit logging of privileged operations.

## 6. Customer booking application

Mobile-first. **Home:** departure town, destination town, travel date, passenger count, search button, popular routes, operators, track parcel shortcut, my tickets shortcut.

**Search results:** operator name and logo, departure/arrival times, boarding and destination station, available seats, price, duration, bus type, amenities. Filter by price, departure time, operator.

**Booking:** search → select bus → boarding/destination points → seats → passenger info → review → payment method → pay → digital QR ticket. Guest checkout using a mobile number.

## 7. Bus operator management

**Fleet:** registration number, fleet number, make/model, seating capacity, seat layout, bus type, amenities, operational status, assigned driver and conductor.

**Routes:** origin, destination, intermediate stops, boarding stations, journey duration, distance, fare configuration.

**Trip schedules:** bus, crew, departure date/time, ETA, available seats, price, booking open/close times, status. Prevent overlapping assignments of the same bus or crew.

Trip statuses: `DRAFT SCHEDULED BOARDING DEPARTED IN_TRANSIT ARRIVED COMPLETED CANCELLED`

## 8. Seat inventory and reservation engine

Concurrency-safe. Layouts: 2×2, 2×3, custom, aisles, driver position, emergency exits. Seat statuses: `AVAILABLE HELD BOOKED BLOCKED`.

On select: validate availability → temporary reservation → hold 10 minutes → initiate payment → confirm after verified payment → release on expiry.

Use transactions, constraints and locking to prevent double bookings; the database is the authoritative source of seat inventory. Counter and online sales use the same inventory engine. MVP 1 reserves a seat for the whole trip (no segment resale). Payments received after reservation expiry go through a controlled exception and refund workflow.

## 9. Payment processing

Provider-independent gateway abstraction. Future: Airtel Money Zambia, MTN MoMo Zambia, Zamtel Money, Visa/Mastercard via licensed providers, cash at authorised counters. Mock provider for dev/test. Do not simulate successful production payments.

Payment statuses: `INITIATED PENDING SUCCESSFUL FAILED EXPIRED REFUND_PENDING REFUNDED`

Implement: unique payment references, idempotency keys, signed webhook verification, duplicate callback detection, status enquiries, reconciliation, refund requests, exception handling, immutable financial audit records. Never issue a confirmed ticket based solely on a client-side payment response. Confirmation must come from a verified provider response or authorised counter sale. Money in integer minor units. Default currency ZMW.

## 10. Digital QR ticketing

Ticket fields: ticket number, booking reference, operator, passenger name, from/to towns, boarding station, departure date/time, seat, bus registration (when assigned), amount paid, QR code, status.

QR contains a cryptographically signed ticket identifier or opaque token; no unnecessary PII. Support PDF tickets, mobile tickets, printable counter tickets, SMS booking references, retrieval by booking reference + verified mobile number.

Ticket statuses: `ISSUED BOARDED USED CANCELLED REFUNDED EXPIRED`

## 11. Passenger boarding verification

Conductor QR scan: validate signature → get ticket → verify trip → verify payment/ticket status → verify boarding point → check already boarded → record boarding event → update manifest → show result. Green valid / Red invalid-cancelled-used / Amber manual verification. Atomic boarding validation against concurrent duplicate scans.

**Offline:** authorised device downloads a signed manifest before departure; validate offline; store events locally and sync later. One designated offline scanning device per trip. Mark offline results and flag sync conflicts.

## 12. Driver and conductor application

Employee auth, assigned trips, bus details, manifest, QR scanner, boarding stats, manual ticket lookup, trip start/complete, GPS sharing, parcel manifest, parcel QR scanning, offline sync, connectivity status. Drivers must not need to interact while driving.

## 13. Live GPS tracking

Smartphone GPS initially. Capture lat, lng, speed, heading, accuracy, timestamp, trip ID, device ID, battery. Intervals: moving 15–30 s, stationary 60 s, offline store and upload later. Start only when an authorised crew member starts an assigned trip; stop on completion.

Customer view: current location, origin/destination, route, last location, ETA (not guaranteed), distance remaining, status, last updated; stale-location warning; real-time updates. MapLibre with a licensed tile provider (not public OSM tiles in production). GPS provider interface for future Traccar/hardware. No dedicated hardware in MVP 1.

## 14. Parcel delivery management

Register: sender name/phone, recipient name/phone, origin, destination, description, weight, dimensions, declared value, charge, operator, trip, payment status, handling instructions, optional photo, external merchant reference. Unique tracking number + printable QR label.

Lifecycle: `REGISTERED PAYMENT_PENDING ACCEPTED AWAITING_DISPATCH LOADED IN_TRANSIT ARRIVED READY_FOR_COLLECTION COLLECTED DELIVERED RETURNED EXCEPTION CANCELLED`

Every transition is a separate tracking event (parcel ID, previous/new status, timestamp, location, employee, operator, trip, notes). Enforce valid transitions. Scans at acceptance, loading, arrival, transfer to counter, collection. Label QR identifies but never authorises release. Collection requires OTP + employee confirmation + proof of collection (name, time, optional signature). Prevent duplicate collection. Public tracking by reference with restricted sensitive info; live bus location once loaded.

## 15. Ticket counter and parcel agent portal

Search trips, select seats, passenger details, cash payments, initiate mobile money, print tickets, authorised reprint, register parcels, print labels, scan arriving parcels, verify collection, daily sales, close cashier shifts. Cashier-level audit trails and daily summaries. Counter sales require connectivity in MVP 1.

## 16. Operator dashboard

Today's departures, active buses, tickets sold, available seats, occupancy, ticket revenue, parcel revenue, cash vs digital, pending payments, boarding progress, parcels in transit / awaiting collection. Reports filterable by date, route, bus, trip, agent, payment method, channel. CSV export.

## 17. Platform administration

Operator registration/approval, activation/suspension, employee oversight, platform-wide transaction monitoring, trip monitoring, live fleet overview, parcel monitoring, commission configuration, reconciliation, refund oversight, audit log review, support cases. KPIs: operators, buses, active trips, tickets sold, GBV, commission revenue, parcel volumes, payment success rate, failed transactions.

## 18. Commission and financial reporting

Per-operator commission: percentage, fixed booking fee, parcel commission, exemptions. Example: fare K250.00, 3% → platform K7.50, operator K242.50. Record gross, commission, provider charges, refunds, net separately. Settlement statements. MVP 1: reconciliation and manual settlement confirmation only. No stored-value wallet or custody of operator funds.

## 19. Notifications

Event-driven: booking confirmation, payment confirmation, departure reminders, cancellation, delays, parcel acceptance/dispatch/arrival, collection OTP, collection confirmation. FCM for push; provider interfaces for SMS and WhatsApp Business. Retry handling and delivery status tracking.

## 20. Database design (original relational list — map to Firestore collections)

users, roles, permissions, user_roles, operators, operator_employees, stations, cities, buses, bus_seat_layouts, bus_seats, routes, route_stops, trips, trip_stops, trip_crew, trip_seats, seat_reservations, bookings, passengers, tickets, boarding_events, payments, payment_attempts, payment_webhooks, refunds, cashier_shifts, gps_devices, gps_locations, trip_events, parcels, parcel_tracking_events, parcel_collection_records, commission_rules, financial_ledger_entries, settlement_statements, notifications, audit_logs, idempotency_keys, outbox_events.

Requirements: unique IDs, referential integrity (enforced in backend), uniqueness, indexes, tenant isolation, transactional integrity, UTC storage, Africa/Lusaka display timezone, geospatial queries for GPS data, configurable retention. Financial records and audit events must never be silently deleted or overwritten.

## 21. API design

Versioned API. Example operations: trips search, trip seats, reservations, bookings, payments initiate/webhooks/status, tickets get, boarding validate/sync, trip manifest/start/complete, tracking location/batch, trip location, parcels create/scan/track/collect, operator reports, admin dashboard. Documented contracts, typed clients, consistent errors, validation, pagination, filtering, correlation IDs.

## 22. Security requirements

OWASP ASVS + OWASP API Security. HTTPS, secure auth, MFA for privileged accounts, RBAC, tenant isolation, rate limiting, input validation, injection prevention, XSS/CSRF protection, webhook verification, encryption of sensitive data, secret management, secure QR tokens, QR key rotation, replay prevention, audit logging, session revocation, backup/recovery, dependency scanning. Never store PAN, CVV or mobile money PINs. Hosted payment flows to minimise PCI scope. Consider Zambia's Data Protection Act. Do not claim compliance without formal verification.

## 23. UI/UX requirements

Mobile-first, clean, fast, low bandwidth, accessible, minimal steps, clear pricing, large QR codes, simple navigation, responsive, clear error and offline states. Customer nav: Home, My Tickets, Track Bus, Track Parcel, Profile. Skeleton loaders, empty states, confirmation dialogs, status indicators. No placeholder UIs for completed features.

## 24. Testing requirements

Concurrent seat reservations, double-booking prevention, expired reservations, duplicate payment callbacks, delayed payment confirmation, amount mismatch, unauthorised tenant access, QR signature validation, duplicate scans, wrong-trip scans, offline boarding sync, GPS sync, invalid parcel transitions, duplicate parcel collection, commission calculations, refunds, permission enforcement. Unit, integration, API, concurrency, Playwright e2e, Flutter tests, k6 load tests.

## 25. Development roadmap

- **Week 1 — Foundation:** repo structure, dev environment, data model, auth, multi-tenancy, roles, operator management, fleet, routes and stations.
- **Week 2 — Booking engine:** trip scheduling, seat layouts, seat inventory, reservation engine, customer search, booking UI, counter sales.
- **Week 3 — Payments and ticketing:** payment abstraction, mock provider, webhooks, QR tickets, PDF tickets, manifest, boarding validation.
- **Week 4 — Tracking and crew app:** Flutter app, assigned trips, QR scanner, GPS tracking, live map, offline location, offline boarding.
- **Week 5 — Parcels:** registration, QR labels, manifests, tracking events, public tracking, collection OTP, proof of collection.
- **Week 6 — Admin and pilot readiness:** operator dashboard, platform admin, commissions, financial reporting, notifications, security testing, load testing, deployment docs, pilot prep.

## 26. Demo data

Cities: Lusaka, Ndola, Kitwe, Livingstone, Chipata, Solwezi, Kabwe, Chingola, Kasama, Mongu. Three fictional operators, fifteen buses, multiple seat layouts, ten routes, thirty trips, one hundred bookings, fifty parcels, simulated GPS movement, successful and failed payments. Fictional names and synthetic customer data only.

## 27. MVP 1 exclusions

Dynamic AI pricing, route optimisation, predictive maintenance, GPS hardware management, automated bank settlements, customer wallets, loyalty, international routes, e-commerce marketplace, multi-leg journeys, segment seat resale, offline ticket sales, courier dispatch optimisation. Architecture should accommodate them later.

## 28. Acceptance criteria

1. Admin can onboard an operator. 2. Operator can register buses and schedule trips. 3. Customers can search trips and select seats. 4. Concurrent customers cannot buy the same seat. 5. Verified payments generate QR tickets. 6. Counter agents sell from the same inventory. 7. Conductors validate tickets and record boarding. 8. Customers track active journeys. 9. Operators register and label parcels. 10. Parcel movements recorded via QR scans. 11. Customers track parcels. 12. Recipients collect parcels via verified release. 13. Operators view sales and passenger reports. 14. Platform admins monitor transactions and commissions. 15. Tenant isolation and security tests pass.

## 29. Execution instructions

Before implementation: inspect repo; create ARCHITECTURE.md, REQUIREMENTS.md, DATABASE_SCHEMA.md, API_SPECIFICATION.md, SECURITY.md, ROADMAP.md, TASKS.md (checkboxes), CLAUDE.md; ADRs for key decisions. Implement incrementally by module. After each module: run tests, fix compile errors, lint, validate data model/rules, update API docs, update TASKS.md, document limitations, commit if git configured. Never mark mocked functionality production-ready. No hardcoded secrets. No unnecessary paid dependencies. External integrations without credentials → provider interface + mock adapter + integration docs. Prioritise transactional integrity, security, maintainability, reliability over feature count. Deliverable: a working, deployable MVP, not UI prototypes.

## Development priorities

P0: operator onboarding, trip scheduling, seat inventory, counter sales, online purchases, mobile money integration, QR ticket validation, live tracking, parcel registration/tracking, QR parcel collection. P1: offline boarding, commission reporting. P2: WhatsApp notifications. MVP 2: GPS hardware, merchant e-commerce integrations.

Customer app ships as a PWA. Only the crew app is native (background GPS, camera, offline). Six weeks is an aggressive pilot target; live mobile money depends on provider specs, credentials and approvals.
