# Bus-It Security (MVP 1)

Status: baseline, 2026-12-04. Owner: Security Engineer. Applies to the Firebase architecture in `docs/ARCHITECTURE.md` (ADR 0001).

**No compliance is claimed.** This document maps controls to OWASP ASVS, the OWASP API Security Top 10, PCI DSS scope and Zambia's Data Protection Act No. 3 of 2021 so gaps are visible. None of these mappings is a formal verification, audit or legal opinion (CLAUDE.md rule 14, NFR-SEC-010). "Implemented" in this document means code exists in the repository; it does not mean the control has been independently tested.

Related: ADR 0004 (server-only writes), 0005 (auth, claims, tenancy), 0008 (QR tokens), 0009 (payments), 0013 (observability), 0014 (uniqueness), 0017 (offline boarding); `firestore.rules`, `storage.rules`, `tests/rules/`; `docs/DATA_OPERATIONS.md` (backups, TTL, retention).

Contents

1. Assets, actors and trust boundaries
2. Threat model (STRIDE per module)
3. Tenant isolation design (claims, callable wrapper, rules)
4. Authentication and session model
5. OWASP ASVS L2 and OWASP API Top 10 mapping
6. Secrets inventory
7. QR key lifecycle and rotation runbook
8. Webhook verification and replay prevention
9. Rate limiting and abuse controls
10. Personal data and Zambia's Data Protection Act 2021 (considerations)
11. PCI DSS scope
12. Logging rules
13. Backup and recovery
14. Dependency and supply-chain scanning
15. Incident response outline
16. Per-milestone security checklist
17. Known defects and open risks

---

## 1. Assets, actors and trust boundaries

### 1.1 Assets (highest value first)

| Asset                                                                                | Where                                                                | Why it matters                                  |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------- |
| Money movements: payments, refunds, ledger, settlements, cashier shifts              | Firestore (`payments`, `refunds`, `ledgerEntries`, ...)              | Fraud, theft, misstatement; must be append-only |
| Seat inventory and tickets                                                           | `trips/*/seats`, `seatHolds`, `bookings`, `tickets`                  | Double selling, free travel, denial of sales    |
| Signing keys (QR / label / manifest Ed25519), webhook secrets, OTP pepper            | Secret Manager                                                       | Forged tickets, forged payment confirmations    |
| Privileged identities (platform admins, operator admins/managers)                    | Firebase Auth + `users`                                              | Full tenant or platform takeover                |
| Personal data: names, phone numbers, emails, parcel sender/recipient, crew locations | `users`, `bookings`, `tickets`, `parcels`, `parcelCollections`, Auth | Privacy harm, DPA obligations                   |
| Parcel release controls (OTP hash, collection proof)                                 | `parcelOtps`, `parcelCollections`, Storage signatures                | Theft of parcels                                |
| Audit trail                                                                          | `auditLogs` + locked Cloud Logging bucket                            | Non-repudiation, investigations                 |
| Availability of search, holds, boarding, tracking                                    | Functions, Firestore                                                 | Revenue and passenger safety on travel days     |

### 1.2 Actors

Anonymous visitor, customer (phone OTP), ticket agent, parcel agent, driver, conductor, operator manager, operator admin, platform support, platform super admin, payment providers (webhooks), SMS/WhatsApp providers, Google Cloud operators (project owners/DevOps), attackers (external, malicious tenant, malicious insider, compromised device).

### 1.3 Trust boundaries

```
                         UNTRUSTED                                   |            TRUSTED (Google Cloud project)
                                                                     |
 [Customer PWA] [Operator web] [Agent web] [Admin web] [Crew app]    |
   browser / Android, attacker-controllable code and storage         |
        |   (TB1) HTTPS + Firebase ID token + App Check token         |
        |------------------------------------------------------------>| Cloud Functions callables (africa-south1)
        |                                                             |   callable(): App Check -> auth -> users/{uid} check
        |                                                             |   -> permission -> Zod strict -> tenant -> service
        |                                                             |   -> Firestore transaction (Admin SDK, bypasses rules)
        |   (TB2) Firestore/Storage SDK reads (onSnapshot, get)       |
        |------------------------------------------------------------>| Firestore / Storage SECURITY RULES (read-only for
        |        (no client writes anywhere)                          |   clients; tenant + role + session checks)
        |                                                             |
 [Payment providers] (TB3) HTTPS webhook, HMAC + timestamp ---------->| payments-webhook (onRequest)
 [SMS/WhatsApp]  <-- (TB4) outbound API calls with secrets -----------| notifications (outbox trigger)
 [Mobile money APIs] <-- (TB4) initiate / status / refund ------------| payments providers
                                                                     |
 [Firebase Auth / Identity Platform] (TB5) issues ID tokens; custom  |
    claims {role, operatorId, cv} set ONLY by functions (Admin SDK)   |
                                                                     |
 [Scheduled jobs europe-west1] (TB6) cross-region to Firestore ------>| same project, service identity
 [CI/CD, project owners] (TB7) deploy, IAM, Secret Manager, rules --->| privileged plane (outside app RBAC)
```

| Boundary | Crossing                    | Controls                                                                                                                                     |
| -------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| TB1      | Client to callable          | TLS (Google front end), App Check (deployed), ID token verification, `users/{uid}` session check, permission, strict Zod, tenant from claims |
| TB2      | Client to Firestore/Storage | Security rules: default deny, zero client writes, tenant + role + session + MFA checks for reads; App Check enforcement (planned Week 6)     |
| TB3      | Provider to webhook         | HMAC-SHA256 over raw body, constant-time compare, 5-minute window, `create()` dedupe, amount/currency match (§8)                             |
| TB4      | Functions to third parties  | Secrets from Secret Manager, TLS, timeouts, response validation, redacted attempt logs                                                       |
| TB5      | Identity provider           | Claims only via Admin SDK in audited callables; claims version; MFA for privileged roles                                                     |
| TB6      | Cross-region scheduled jobs | Same project/service account; jobs never decide correctness (transactions do)                                                                |
| TB7      | Admin plane                 | Least-privilege IAM, MFA on Google accounts, no downloaded service-account keys, deploys from CI with Workload Identity Federation (planned) |

---

## 2. Threat model (STRIDE per module)

S = Spoofing, T = Tampering, R = Repudiation, I = Information disclosure, D = Denial of service, E = Elevation of privilege. "Status" is the mitigation status (see §5 legend). Only the most relevant threats per module are listed.

### 2.1 auth / tenancy (claims, sessions)

| STRIDE | Threat                                                  | Mitigation                                                                                                                      | Status                                  |
| ------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| S      | Stolen admin password                                   | TOTP MFA for platform roles, OPERATOR_ADMIN, OPERATOR_MANAGER, enforced in `callable()` and in rules                            | Implemented (code + rules)              |
| S      | SMS OTP interception / SIM swap for customers and crew  | Crew phones registered as devices; crew actions need trip assignment; customer accounts hold no stored value; SMS region policy | Planned Week 2/4                        |
| E      | Client sets its own claims or writes `users.role`       | Claims only via Admin SDK; `users` not client-writable (rules + tests)                                                          | Implemented                             |
| E      | Revoked/deactivated staff keeps using a 1-hour ID token | `claimsVersion` + status checked per callable and per rules request against `users/{uid}`                                       | Implemented                             |
| E      | Operator role passes another `targetOperatorId`         | `resolveTenant` → TENANT_MISMATCH; `assertCanAccessTenant` → NOT_FOUND                                                          | Implemented                             |
| R      | Admin denies changing a role                            | Audited callables (`writeAudit` in the same transaction) + locked log bucket                                                    | Implemented helper; sink planned Week 6 |
| I      | Account enumeration via auth errors                     | Generic messages; NOT_FOUND for other tenants' data                                                                             | Implemented (wrapper)                   |

### 2.2 operators / employees

| STRIDE | Threat                                                | Mitigation                                                                                        | Status                                         |
| ------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| E      | OPERATOR_ADMIN grants themselves platform permissions | `PLATFORM_ONLY_PERMISSIONS` stripped for operator roles; actor cannot grant permissions they lack | Implemented (shared) / handler Week 1          |
| E      | Manager assigns roles                                 | `ASSIGNABLE_ROLES`: managers assign nothing                                                       | Implemented (shared)                           |
| D      | Deactivating the last OPERATOR_ADMIN / super admin    | Service guard (API spec)                                                                          | Planned Week 1                                 |
| T      | Suspended operator keeps selling                      | Sales/scheduling callables check `OPERATOR_NOT_ACTIVE`; rules allow suspended staff read-only     | Planned Week 1-2 (services); rules Implemented |

### 2.3 fleet / routes / trips

| STRIDE | Threat                                  | Mitigation                                                                                                               | Status         |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- |
| T      | Fare changed after sale                 | Trips snapshot fares; tickets snapshot amounts                                                                           | Planned Week 2 |
| T      | Seat layout edited under sold tickets   | Layout immutable once `inUse` (new version)                                                                              | Planned Week 1 |
| I      | Public trip docs leak staff identifiers | Trip docs are public when `isPublic`; they carry `driverUid`, `conductorUid`, `crewUids`, `offlineScanner` (see §17 D-8) | Open risk      |
| D      | Bulk trip creation abuse                | ≤ 31 dates per call, `maxInstances`, permission `trip:manage`                                                            | Planned Week 2 |

### 2.4 inventory / bookings

| STRIDE | Threat                                    | Mitigation                                                                                                          | Status              |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------- |
| T      | Double booking under concurrency          | Per-seat docs in transactions; expired HELD = available in-transaction                                              | Planned Week 2      |
| D      | Seat hoarding (bots hold every seat)      | App Check; `maxActiveHoldsPerUser` 2; ≤ 6 seats/hold; 10-minute holds; per-uid rate bucket; phone-verified accounts | Planned Week 2      |
| I      | Seat docs reveal who bought what          | Seat docs carry no PII (only ids); rules allow public read only for public trips                                    | Implemented (rules) |
| E      | Customer reads another customer's booking | Rules: `customerUid == auth.uid`; callable checks ownership                                                         | Implemented (rules) |
| T      | Client-supplied price                     | Amounts computed server-side from trip snapshot; never from input                                                   | Planned Week 2      |

### 2.5 payments / refunds / cashier / ledger

| STRIDE | Threat                                    | Mitigation                                                                                                    | Status                      |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------- |
| S      | Forged webhook confirms an unpaid booking | HMAC + timestamp + dedupe + amount/currency check; optional server-to-server status query before issuing (§8) | Planned Week 3              |
| S      | Client "payment success" screen trusted   | Tickets issued only from verified webhook, status query or counter cash (ADR 0009)                            | Planned Week 3              |
| T      | Replayed webhook issues tickets twice     | `paymentWebhooks/{provider}__{eventId}` `create()`; state machine; idempotency keys                           | Planned Week 3              |
| E      | Mock provider active in production        | `assertNotProduction()`; registry excludes MOCK; see §17 D-1 (BUSIT_ENV default fails open)                   | Implemented with defect D-1 |
| T      | Ledger edited to hide fraud               | Append-only `create()`; reversing entries; no client writes; daily export with retention lock                 | Planned Week 3/6            |
| T      | Cashier under-declares cash               | Shift counters incremented inside sale transactions; variance on close; reconciliation by manager; audit      | Planned Week 2              |
| E      | Refund approval by requester              | `refund:approve` only OPERATOR_ADMIN/platform; service rejects approver == requester (recommended)            | Planned Week 3              |
| I      | Payer MSISDN in logs                      | `redact()` masks phone keys and E.164 values (see D-4 for gaps)                                               | Implemented with defect D-4 |

### 2.6 ticketing / boarding

| STRIDE | Threat                                 | Mitigation                                                                                                                          | Status                            |
| ------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| S      | Forged QR                              | Ed25519 signatures with kid (ADR 0008)                                                                                              | Planned Week 3                    |
| T      | Screenshot replay                      | Single-use ISSUED→BOARDED transaction; trip binding; offline conflicts flagged                                                      | Planned Week 3                    |
| E      | Unassigned conductor boards passengers | `NOT_ASSIGNED_TO_TRIP`; rules restrict boarding-event reads to assigned crew                                                        | Rules Implemented; service Week 3 |
| R      | Conductor denies a manual override     | `boarding-manualBoard` audited; device id + scannedByUid on events                                                                  | Planned Week 3                    |
| I      | Offline manifest on a lost phone       | Designated device only, short validity (`validUntil`), names only (no phones), device registration, remote revoke by re-designation | Planned Week 4                    |

### 2.7 tracking

| STRIDE | Threat                       | Mitigation                                                                                                                                | Status            |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| S      | Fake GPS points              | Assigned crew only; speed/skew plausibility; device registration                                                                          | Planned Week 4    |
| I      | Stalking a bus / crew member | Public location only while trip `isPublic`; history staff-only, 90-day TTL; no crew identity on public doc (see D-9 for deviceId/battery) | Rules Implemented |
| D      | Location write flood         | ≤ 120 points per call, App Check, `maxInstances`                                                                                          | Planned Week 4    |

### 2.8 parcels

| STRIDE | Threat                             | Mitigation                                                                                    | Status                             |
| ------ | ---------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| S      | Collector impersonates recipient   | OTP to recipient phone + employee confirmation + proof; label QR never authorises release     | Planned Week 5                     |
| T      | OTP brute force                    | 6 digits, 5 attempts then lock, 72 h expiry, HMAC with pepper, 3 resends/day                  | Planned Week 5                     |
| T      | Double collection                  | `parcelCollections/{parcelId}` `create()`                                                     | Planned Week 5                     |
| I      | Public tracking leaks names/phones | `parcels-trackParcel` returns city-level events only; parcels never publicly readable (rules) | Rules Implemented; callable Week 5 |
| I      | Tracking-number enumeration        | Random Crockford base32 references; per-IP and per-reference rate limits                      | Planned Week 5                     |
| T      | Evidence files replaced            | Storage: create-only, `uploadedBy == uid`, tenant path, type/size limits                      | Implemented (rules)                |

### 2.9 notifications

| STRIDE | Threat                                     | Mitigation                                                                           | Status            |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------------ | ----------------- |
| S      | SMS spoofing / phishing using our brand    | Sender ID registration with provider; messages never contain links that ask for PINs | Planned Week 5    |
| D      | SMS pumping (toll fraud) via OTP endpoints | Rate limits; Identity Platform SMS region policy (allow +260 only)                   | Planned Week 2    |
| I      | Notification content leaks                 | Only recipient + platform read `notifications`; push payloads carry ids, not PII     | Rules Implemented |

### 2.10 reporting / audit / platform admin

| STRIDE | Threat                          | Mitigation                                                                           | Status                             |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- |
| I      | CSV export link shared publicly | Server-only Storage paths; 15-minute signed URLs; export audited                     | Rules Implemented; callable Week 6 |
| I      | Cross-tenant report data        | Tenant from claims; reports read through callables                                   | Planned Week 6                     |
| R      | Silent audit-log reading        | `auditLogs` not directly readable by anyone; `audit-queryAuditLogs` audits each read | Rules Implemented                  |
| T      | Audit tampering                 | Append-only, no client writes; mirrored to retention-locked log bucket               | Planned Week 6 (sink)              |
| D      | Expensive report queries        | 92-day range cap, pagination, `dailyStats` aggregates                                | Planned Week 6                     |

### 2.11 Client apps and Storage

| STRIDE | Threat                                       | Mitigation                                                                                 | Status              |
| ------ | -------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------- |
| T      | XSS via uploaded SVG logo                    | Only png/jpeg/webp; random file names; served from Firebase Storage domain, not app origin | Implemented (rules) |
| T      | XSS in web apps                              | React escaping; strict CSP; no `dangerouslySetInnerHTML` on user data                      | Planned Week 1-6    |
| S      | CSRF                                         | Callables use bearer ID tokens, not cookies                                                | By design           |
| I      | Tokens in localStorage on shared counter PCs | Session persistence `browserSessionPersistence` on agent-web; auto sign-out on shift close | Planned Week 2      |

---

## 3. Tenant isolation design

Tenant isolation is enforced at three independent layers. A failure in one layer must not expose another tenant's data.

### 3.1 Layer 1: identity claims

- Custom claims are exactly `{role, operatorId?, cv}` (`BusItClaims` in `packages/shared/src/roles.ts`), set only by Admin-SDK code in audited callables or the bootstrap script.
- Operator roles must carry `operatorId`; platform roles must not (rejected in `buildAuthContext` and in rules).
- No claim = CUSTOMER.
- Permissions are not in claims. They come from `ROLE_PERMISSIONS[role]` plus `users/{uid}.permissionGrants/permissionRevokes`; platform-only permissions are always stripped from operator roles.

### 3.2 Layer 2: callable wrapper and services

- `callable()` (`functions/src/lib/with-auth.ts`) verifies the ID token, loads `users/{uid}` for staff, rejects inactive users and stale claims (`claimsVersion`, role, operator), enforces MFA for privileged roles, checks the registry permission, validates input strictly.
- Handlers derive the tenant from claims with `resolveTenant` / `requireTenant` (`auth-context.ts`). Platform roles may pass `targetOperatorId` (flagged `crossTenant`, audited). Operator roles passing another tenant get `TENANT_MISMATCH`.
- After loading any tenant document, services call `assertCanAccessTenant`, which returns `NOT_FOUND` for other tenants (no existence oracle).
- Repositories write `operatorId` on every tenant-owned document; child documents copy the parent's `operatorId`.
- **This layer is the enforcement point for all writes.** The Admin SDK bypasses rules, so emulator service tests (not rules tests) must prove write isolation (NFR-TEST-002).

### 3.3 Layer 3: security rules (defence in depth for reads)

`firestore.rules` and `storage.rules`:

- **Default deny; zero client writes.** No `allow write/create/update/delete` exists in `firestore.rules`. Storage allows only logo, bus-photo and parcel-evidence uploads.
- **Session check per request.** Staff reads `get()` `users/{uid}` and require `status == ACTIVE`, `claimsVersion == token.cv`, matching role and operator. This closes the up-to-1-hour window in which a revoked ID token would still be accepted by Firestore (Firestore rules do not check token revocation).
- **MFA in rules.** Platform roles, OPERATOR_ADMIN and OPERATOR_MANAGER need `firebase.sign_in_second_factor` in the token, otherwise every staff read is denied. Direct Firestore reads therefore cannot bypass the MFA check done by callables.
- **Operator status.** Staff of ACTIVE and SUSPENDED operators can read their tenant (suspension blocks sales and scheduling in callables, but already-sold trips must run and cash must be reconciled). Staff of PENDING_APPROVAL, DEACTIVATED or missing operators read nothing except their own operator document (so the UI can show the status). For a security-driven suspension, deactivate the employees (cv bump) or set the operator to DEACTIVATED.
- **Role-based reads.** Rules cannot see per-user grants/revokes, so they grant reads only to roles that hold the matching read permission by default, and are narrower than permissions where a callable exists (e.g. conductors read manifests through `boarding-getManifest`, not `tickets`). If a revoke must stop direct reads, that collection must be read only through callables.
- **Cost of the checks:** a staff query or listener costs up to 2 extra document reads (users + operators) and 1 more for subcollections authorised via their parent; public seat-map listeners cost 1 extra read (the trip). Acceptable at pilot scale.

### 3.4 Read matrix implemented in `firestore.rules`

"Own" = staff whose claim `operatorId` equals the document's (or parent's) `operatorId`. MGMT = OPERATOR_ADMIN + OPERATOR_MANAGER. All staff and platform rows also require a current session and MFA where applicable.

| Collection                                                                                                 | Public                 | Customer (owner field) | Own staff roles                             | Platform | Notes                                                                            |
| ---------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------- | ------------------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `users/{uid}`                                                                                              | -                      | self (get only)        | MGMT (users of own operator)                | yes      |                                                                                  |
| `operators/{id}`                                                                                           | -                      | -                      | all roles, any operator status (get only)   | yes      | not public; trips carry `operatorName`/`operatorLogoPath`                        |
| `operatorEmployees`                                                                                        | -                      | -                      | all                                         | yes      |                                                                                  |
| `cities`, `stations`, `config/platformSettings`                                                            | yes                    | yes                    | yes                                         | yes      |                                                                                  |
| `config/qrPublicKeys`                                                                                      | -                      | -                      | all (any tenant)                            | yes      | public keys, not secret                                                          |
| other `config/*`                                                                                           | -                      | -                      | -                                           | -        |                                                                                  |
| `seatLayouts`, `buses`                                                                                     | -                      | -                      | MGMT                                        | yes      | fleet:read                                                                       |
| `routes`                                                                                                   | -                      | -                      | MGMT, TICKET_AGENT, PARCEL_AGENT            | yes      | route:read                                                                       |
| `trips`                                                                                                    | when `isPublic`        | when `isPublic`        | all                                         | yes      |                                                                                  |
| `trips/*/seats`                                                                                            | when parent `isPublic` | when parent `isPublic` | all (via parent)                            | yes      |                                                                                  |
| `trips/*/events`                                                                                           | -                      | -                      | all (via parent)                            | yes      |                                                                                  |
| `trips/*/boardingEvents`                                                                                   | -                      | -                      | MGMT; DRIVER/CONDUCTOR in parent `crewUids` | yes      |                                                                                  |
| `seatHolds`                                                                                                | -                      | `holderUid`            | MGMT, TICKET_AGENT                          | yes      |                                                                                  |
| `bookings`, `tickets`                                                                                      | -                      | `customerUid`          | MGMT, TICKET_AGENT                          | yes      | conductors use manifest callables                                                |
| `payments`                                                                                                 | -                      | `initiatedByUid`       | MGMT, TICKET_AGENT, PARCEL_AGENT            | yes      |                                                                                  |
| `payments/*/attempts`                                                                                      | -                      | -                      | OPERATOR_ADMIN (via parent)                 | yes      |                                                                                  |
| `paymentWebhooks`, `supportCases`                                                                          | -                      | -                      | -                                           | yes      |                                                                                  |
| `refunds`, `commissionRules`, `dailyStats`, `devices`                                                      | -                      | -                      | MGMT                                        | yes      |                                                                                  |
| `cashierShifts`                                                                                            | -                      | -                      | MGMT; the agent's own (`agentUid`)          | yes      |                                                                                  |
| `ledgerEntries`, `settlementStatements`                                                                    | -                      | -                      | OPERATOR_ADMIN                              | yes      |                                                                                  |
| `tripLocations/{tripId}`                                                                                   | when `isPublic`        | when `isPublic`        | all                                         | yes      |                                                                                  |
| `tripLocations/*/history`                                                                                  | -                      | -                      | MGMT (via parent trip)                      | yes      |                                                                                  |
| `parcels`, `parcels/*/events`, `parcelCollections`                                                         | -                      | -                      | MGMT, PARCEL_AGENT                          | yes      | crew use `parcels-getTripParcelManifest`; public tracking via callable           |
| `notifications`                                                                                            | -                      | `recipientUid`         | -                                           | yes      |                                                                                  |
| `auditLogs`                                                                                                | -                      | -                      | -                                           | **-**    | stricter than schema: reads only via `audit-queryAuditLogs` so reads are audited |
| `parcelOtps`, `pushTokens`, `idempotencyKeys`, `outboxEvents`, `uniqueKeys`, `rateLimits`, `scheduleLocks` | -                      | -                      | -                                           | -        | server-only                                                                      |

Writes: denied for every collection, every role (Admin SDK only).

### 3.5 Query contract for client developers

Firestore rules are not filters: a query is rejected unless the rule holds for every document it could return.

| Client need                                                                      | Query                                                                                                                                                   |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any tenant collection (staff)                                                    | must include `where('operatorId', '==', claims.operatorId)`                                                                                             |
| Crew "my trips"                                                                  | `where('operatorId','==',op).where('crewUids','array-contains',uid).orderBy('departureAt')` (needs composite index operatorId + crewUids + departureAt) |
| Agent "my shifts"                                                                | `where('operatorId','==',op).where('agentUid','==',uid)`                                                                                                |
| Customer tickets / bookings                                                      | `where('customerUid','==',uid).orderBy('departureAt','desc')`                                                                                           |
| Customer holds / payments / inbox                                                | `where('holderUid', '==', uid)`, `where('initiatedByUid', '==', uid)`, `where('recipientUid', '==', uid).orderBy('createdAt', 'desc')`                  |
| Public trips (rare; search is a callable)                                        | `where('isPublic','==',true)`                                                                                                                           |
| Seat map, trip events, boarding events, history, payment attempts, parcel events | listen to the whole subcollection of one parent; no filter needed (authorised via the parent)                                                           |
| Collection-group queries                                                         | **not allowed from clients**; use reporting callables                                                                                                   |
| Platform                                                                         | any query, read-only                                                                                                                                    |

Privileged web apps (operator-web, platform-admin) must complete TOTP sign-in before any Firestore listener is attached, otherwise reads fail with `permission-denied`. In the Auth emulator (no TOTP), enrol an SMS second factor for local testing of direct reads, or read through callables (the emulator sets `REQUIRE_STAFF_MFA=false` only for callables; rules have no emulator bypass by design).

### 3.6 Storage design (`storage.rules`)

| Path                                                         | Read                                  | Write                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `operators/{op}/logo/{file}`                                 | public                                | OPERATOR_ADMIN of `op` (ACTIVE) or PLATFORM_SUPER_ADMIN; png/jpeg/webp; ≤ 1 MiB; create/update/delete |
| `operators/{op}/busPhotos/{file}`                            | staff of `op`, platform               | MGMT of `op` (ACTIVE); images ≤ 2 MiB; create-only; `uploadedBy == uid`                               |
| `operators/{op}/parcelPhotos/{file}`                         | MGMT + PARCEL_AGENT of `op`, platform | same roles (ACTIVE); images ≤ 5 MiB; create-only; `uploadedBy == uid`                                 |
| `operators/{op}/parcelSignatures/{file}`                     | MGMT + PARCEL_AGENT of `op`, platform | same roles (ACTIVE or SUSPENDED); images ≤ 512 KiB; create-only; `uploadedBy == uid`                  |
| `operators/{op}/tickets/{ticketId}.pdf`                      | **no client access**                  | server only                                                                                           |
| `operators/{op}/exports/**`, `operators/{op}/settlements/**` | **no client access**                  | server only                                                                                           |
| anything else                                                | deny                                  | deny                                                                                                  |

File names must be random ids `[A-Za-z0-9_-]{8,64}.(png|jpg|jpeg|webp)`. SVG is refused (script execution risk).

**Ticket PDF decision: signed URLs only.** `ticketing-getTicketPdf` / `ticketing-reprintTicket` authorise the caller (owner, phone-verified retrieval, or `ticket:reprint` staff), generate or fetch the PDF and return a V4 signed URL valid 15 minutes. Rules give no client access to PDFs, because (a) counter and guest flows have no `customerUid`, (b) the callable can audit reprints, (c) a single authorisation path is easier to reason about. Consequence: signed URLs are bearer links; they must not be logged, and the 15-minute expiry is the only revocation.

Callables that accept a Storage path (`logoPath`, `photoPath`, `signaturePath`) must check that the path starts with `operators/{callerTenant}/<expected folder>/`, that the object exists, and (for evidence) that `metadata.uploadedBy` equals the caller.

---

## 4. Authentication and session model

| Population                                       | Sign-in                   | Second factor        | Notes                                                     |
| ------------------------------------------------ | ------------------------- | -------------------- | --------------------------------------------------------- |
| Customers                                        | Phone OTP (Firebase Auth) | none                 | verified phone = ticket-retrieval credential              |
| Drivers, conductors                              | Phone OTP                 | none (device-bound)  | registered device; trip assignment checks                 |
| Ticket and parcel agents                         | Email + password          | recommended (Week 6) | counter PCs: session persistence, sign-out on shift close |
| OPERATOR_ADMIN, OPERATOR_MANAGER, platform roles | Email + password          | **TOTP required**    | enforced in callables (`REQUIRE_STAFF_MFA`) and rules     |

- **Passwords:** Identity Platform password policy (min 12 chars, require enforcement on sign-in), email enumeration protection enabled, password-setup links instead of initial passwords (Planned Week 1).
- **TOTP MFA:** Identity Platform TOTP enabled for the project; privileged users enrol at first sign-in (`mfaEnrolled` on `users`). Recovery: a platform super admin resets MFA via an audited callable after out-of-band identity verification (Planned Week 6).
- **Claims versioning:** any change to role, operator or status bumps `users.claimsVersion`, sets new claims with the new `cv`, and calls `revokeRefreshTokens(uid)`. Every callable and every staff rules request compares `token.cv` with `users.claimsVersion`; clients receiving `STALE_CLAIMS` call `getIdToken(true)`.
- **Revocation:** deactivation = disable Auth user + revoke refresh tokens + cv bump + status DEACTIVATED. Effect: immediate for callables and rules (users doc check). Customers have no per-request users check; a disabled customer's ID token remains valid for up to 1 hour for their own data only (accepted).
- **App Check:** enforced on all deployed callables (`enforceAppCheck()`); providers reCAPTCHA Enterprise (web) and Play Integrity (Android). Firestore and Storage App Check enforcement is a console switch: turn on after all clients ship App Check (Planned Week 6, monitor the "unverified requests" metric first). Consider `consumeAppCheckToken` (limited-use tokens) for `payments-initiatePayment`, `bookings-lookupBooking`, `parcels-trackParcel` (Planned Week 6).
- **Bootstrap:** first PLATFORM_SUPER_ADMIN by an Admin-SDK script run by a project owner; the script is audited to Cloud Logging and refuses to run if a super admin exists.
- **Phone auth abuse:** Identity Platform SMS region policy allow-list `ZM`; reCAPTCHA / Play Integrity for phone auth; Firebase test numbers only in dev projects.

---

## 5. OWASP ASVS L2 and OWASP API Security Top 10 mapping

Legend: **Implemented** = code or rules exist in this repo now (not independently verified); **Planned week N** = scheduled per `docs/ROADMAP.md`; **N/A** = not applicable to this architecture, with reason. This mapping uses ASVS 4.0.3 chapter numbering; re-map to ASVS 5.0 before any formal assessment (Planned week 6).

### 5.1 ASVS 4.0.3 Level 2 (by requirement area)

| ASVS     | Area                                                  | Bus-It control                                                                                         | Status                                                      |
| -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| V1.1     | Secure SDLC, threat modelling                         | This document; ADRs; security checklist per milestone                                                  | Implemented (docs)                                          |
| V1.2     | Authentication architecture                           | Single `callable()` entry; Firebase Auth; no custom crypto for auth                                    | Implemented                                                 |
| V1.4     | Access-control architecture                           | Central permission map + tenant helpers + rules                                                        | Implemented                                                 |
| V1.5     | Input/output architecture                             | Zod schemas in shared contract; strict objects                                                         | Implemented                                                 |
| V1.6     | Cryptographic architecture                            | Ed25519 for QR; HMAC-SHA256 for webhooks/OTP; keys in Secret Manager                                   | Planned week 3                                              |
| V1.14    | Configuration architecture / segregation              | Separate dev/staging/prod projects; env guard                                                          | Planned week 1 (staging), week 6 (prod)                     |
| V2.1     | Password security                                     | Identity Platform password policy, min length 12, breached-password check not available natively (gap) | Planned week 1                                              |
| V2.2     | General authenticator security, anti-automation       | App Check, rate limits, SMS region policy                                                              | Planned week 2                                              |
| V2.5     | Credential recovery                                   | Password reset links; MFA reset via audited admin flow                                                 | Planned week 6                                              |
| V2.7     | Out-of-band verifiers (SMS OTP)                       | Firebase phone auth (6-digit, expiring, rate-limited by Google)                                        | Implemented (platform feature)                              |
| V2.8     | One-time verifiers (TOTP)                             | Identity Platform TOTP for privileged roles                                                            | Planned week 1 (enable in project); enforcement Implemented |
| V3.1-3.5 | Session management / token-based sessions             | Firebase ID tokens (1 h), refresh token revocation, cv check per request                               | Implemented                                                 |
| V3.3     | Session termination                                   | Deactivation revokes; sign-out on shift close                                                          | Partially implemented (revocation); sign-out Planned week 2 |
| V4.1     | General access control (deny by default, server-side) | Default-deny rules; permission per callable                                                            | Implemented                                                 |
| V4.2     | Operation-level access control (IDOR)                 | Tenant from claims, `assertCanAccessTenant`, owner checks; rules owner fields                          | Implemented (helpers, rules); per-module Week 1-6           |
| V4.3     | Admin interfaces (MFA)                                | MFA for admin roles in callables and rules                                                             | Implemented                                                 |
| V5.1     | Input validation                                      | `z.strictObject`, unknown fields rejected                                                              | Implemented                                                 |
| V5.2     | Sanitisation (no HTML, SVG, templates from users)     | No HTML rendering of user data; no SVG uploads                                                         | Implemented (storage); web Planned week 1-6                 |
| V5.3     | Output encoding / injection                           | No SQL; Firestore SDK parameterised; React escaping; CSV export formula-injection escaping (`=+-@`)    | Planned week 6 (CSV)                                        |
| V6.2     | Algorithms                                            | Ed25519, HMAC-SHA256, SHA-256; Node `crypto` only                                                      | Planned week 3                                              |
| V6.4     | Secret management                                     | Secret Manager via `defineSecret`; no secrets in repo                                                  | Implemented (policy, gitignore); secrets Planned week 3     |
| V7.1     | Log content (no credentials/PII)                      | `redact()` in logger and audit                                                                         | Implemented with gaps (D-4, D-5)                            |
| V7.2     | Log processing / security events logged               | Audit of privileged ops; auth failures logged with appCode                                             | Implemented (helper)                                        |
| V7.3     | Log protection                                        | Locked log bucket for audit                                                                            | Planned week 6                                              |
| V7.4     | Error handling (generic errors, correlation id)       | `toHttpsError` generic INTERNAL message + correlationId                                                | Implemented                                                 |
| V8.1     | General data protection                               | Data minimisation (no PII in seats/QR/public tracking)                                                 | Implemented (rules); per-module Week 2-5                    |
| V8.2     | Client-side data protection                           | No PII in localStorage beyond Firebase session; offline manifest in app-private sqflite                | Planned week 4                                              |
| V8.3     | Sensitive private data (retention, deletion, export)  | TTLs; anonymisation on erasure; subject access process (§10)                                           | Planned week 6                                              |
| V9.1     | TLS for all client connectivity                       | Google-managed TLS on Hosting/Functions/Firestore                                                      | Implemented (platform)                                      |
| V9.2     | Server communications security                        | HTTPS to providers; certificate validation default in Node                                             | Planned week 3                                              |
| V10.3    | Application integrity / supply chain                  | Lockfile, `npm ci`, Dependabot, CodeQL, npm audit                                                      | Planned week 1 (CI)                                         |
| V11.1    | Business logic security                               | State machines, transactions, idempotency, single-use boarding, OTP limits                             | Implemented (shared + helpers); modules Week 2-5            |
| V12.1    | File upload limits                                    | Storage rules: size, type, name                                                                        | Implemented                                                 |
| V12.4    | File storage (no execution, not in web root)          | Firebase Storage domain, never app origin; server-only PDFs                                            | Implemented                                                 |
| V13.1    | Generic web service security                          | Callables only; App Check                                                                              | Implemented                                                 |
| V13.2    | RESTful (webhook) security                            | HMAC + timestamp + dedupe                                                                              | Planned week 3                                              |
| V14.2    | Dependency management                                 | See §14                                                                                                | Planned week 1                                              |
| V14.4    | HTTP security headers                                 | CSP, HSTS, X-Content-Type-Options, frame-ancestors via Next.js headers / Hosting                       | Planned week 1-2 (per app)                                  |
| V14.5    | HTTP request header validation (CORS)                 | Callables handle CORS; webhook endpoint accepts POST only                                              | Planned week 3                                              |

### 5.2 OWASP API Security Top 10 (2023)

| Item                                                 | Bus-It control                                                                                                                                  | Status                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| API1 Broken Object Level Authorization               | Tenant from claims; `assertCanAccessTenant` → NOT_FOUND; owner checks; rules per collection; rules tests for every collection                   | Implemented (helpers, rules); module tests Week 1-6                   |
| API2 Broken Authentication                           | Firebase Auth; MFA for privileged roles; cv check; App Check; phone-auth abuse controls                                                         | Implemented (core); abuse controls Planned week 2                     |
| API3 Broken Object Property Level Authorization      | Strict input schemas (no mass assignment); output schemas; platform-only fields rejected for operator roles; see D-6 (prod output not stripped) | Implemented with defect D-6                                           |
| API4 Unrestricted Resource Consumption               | `maxInstances`, pagination ≤ 100, batch caps (≤ 200 events, ≤ 120 points, ≤ 31 dates), rate limits, budget alerts                               | Partially implemented (caps in schemas); rate limits Planned week 2-5 |
| API5 Broken Function Level Authorization             | Registry permission per callable; `devOnly` callables rejected in prod                                                                          | Implemented                                                           |
| API6 Unrestricted Access to Sensitive Business Flows | Seat-hold limits, OTP attempt limits, booking lookup rate limits, App Check                                                                     | Planned week 2/5                                                      |
| API7 Server Side Request Forgery                     | No user-supplied URLs fetched; provider endpoints from config only                                                                              | N/A by design (re-check when adding Traccar/webhook callbacks)        |
| API8 Security Misconfiguration                       | Default-deny rules; env fail-closed guard (see D-1); headers; least-privilege IAM                                                               | Implemented with defect D-1                                           |
| API9 Improper Inventory Management                   | Single `CALLABLES` registry; versioned callables (`V2`); dev-only flag; API spec                                                                | Implemented                                                           |
| API10 Unsafe Consumption of APIs                     | Provider responses validated with Zod; amounts re-checked against our records; webhook never trusted alone for amounts                          | Planned week 3                                                        |

---

## 6. Secrets inventory (Secret Manager only)

All secrets are declared with `defineSecret()` and bound only to the functions that need them (`secrets: [...]` in callable options). Never in code, `.env`, CI variables, Firestore or logs. Local development uses `functions/.secret.local` (gitignored) with dev-only values.

| Secret name                          | Content                                                                        | Bound to                                         | Rotation                                                       | Status                                  |
| ------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------- |
| `QR_SIGNING_KEYS`                    | JSON `{activeKid, keys: {kid: pkcs8Pem}}` Ed25519                              | ticketing, parcels (labels), boarding (manifest) | yearly, or immediately on compromise (§7)                      | Planned week 3                          |
| `PARCEL_OTP_PEPPER`                  | 32 random bytes, HMAC key for `parcelOtps.otpHash`                             | parcels                                          | yearly; rotation invalidates outstanding OTPs (resend)         | Planned week 5                          |
| `RATE_LIMIT_PEPPER`                  | 32 random bytes, HMAC key for hashed IPs/references in `rateLimits`            | public callables, lookup callables               | quarterly (buckets reset; acceptable)                          | Planned week 2                          |
| `PAYMENT_<PROVIDER>_WEBHOOK_SECRET`  | HMAC secret per provider (AIRTEL_MONEY, MTN_MOMO, ZAMTEL_KWACHA, CARD_GATEWAY) | payments-webhook                                 | per provider policy; support 2 active versions during rotation | Planned week 3                          |
| `PAYMENT_<PROVIDER>_API_CREDENTIALS` | client id/secret, API keys, subscription keys                                  | payments (initiate, query, refund)               | per provider policy, at least yearly                           | Planned week 3 (when credentials exist) |
| `PAYMENT_MOCK_WEBHOOK_SECRET`        | HMAC secret for the MOCK provider (**MOCK — not for production**)              | payments (non-production projects only)          | n/a                                                            | Planned week 3                          |
| `SMS_PROVIDER_API_KEY`               | SMS gateway credentials                                                        | notifications                                    | yearly                                                         | Planned week 5                          |
| `WHATSAPP_ACCESS_TOKEN`              | WhatsApp Business API token                                                    | notifications                                    | per Meta policy                                                | Planned week 6 (P2)                     |

Not secrets (but restrict them): Firebase web config (public by design; protect with App Check and rules), map tile API key (restrict by HTTP referrer / Android package), reCAPTCHA site key.

Service accounts: no downloaded keys. Functions use their runtime service account with least-privilege roles (Firestore user, Secret Manager accessor on named secrets only, Storage object admin on the app bucket, `iam.serviceAccountTokenCreator` on itself for V4 signed URLs). CI deploys via Workload Identity Federation (Planned week 1).

Access to Secret Manager: only the DevOps lead and Security Engineer (`roles/secretmanager.admin`); access is logged by Cloud Audit Logs (Data Access logs enabled for Secret Manager).

---

## 7. QR key lifecycle and rotation runbook

Format and verification: ADR 0008. Keys: Ed25519; `kid` = `qr-YYYYMM-<4 random>`.

### 7.1 States

`VERIFY_ONLY` (distributed, not signing) → `ACTIVE` (signs new tokens; exactly one) → `VERIFY_ONLY` (retired from signing, still verifies issued tokens) → `REVOKED` (rejected everywhere).

### 7.2 Scheduled rotation (yearly or on staff change of key custodians)

1. Generate a key pair offline on a trusted workstation (`functions/scripts/qr-keys.ts generate`, Planned week 3). Never paste private keys into tickets, chat or logs.
2. Add a new Secret Manager version of `QR_SIGNING_KEYS` containing the old ACTIVE key and the new key; `activeKid` unchanged.
3. Publish the new public key to `config/qrPublicKeys` with status `VERIFY_ONLY` (script, audited).
4. Wait until all crew devices have refreshed keys (crew app fetches on start and before offline manifest download; check `devices.lastSeenAt` > publish time for all active devices, at least 48 h).
5. Switch `activeKid` to the new kid in both the secret and `config/qrPublicKeys`; old key becomes `VERIFY_ONLY`. Redeploy/restart functions so they read the new secret version (pin secret versions explicitly; do not rely on `latest`).
6. After the last departure date of any ticket signed with the old kid (query `tickets` by `qrKid` and `departureAt`), set the old key `REVOKED` and remove it from the secret.
7. Record every step in the change log with correlation ids; `auditLogs` entries are written by the script.

### 7.3 Emergency rotation (suspected private-key compromise)

1. Declare a Sev-1 incident (§15).
2. Generate a new key; make it `ACTIVE` immediately (skip the distribution wait). Mark the compromised kid `REVOKED` in `config/qrPublicKeys`.
3. Crew apps must refresh keys before boarding; until they do, offline validation of new tickets returns AMBER (manual check) and online validation still works.
4. Re-sign all `ISSUED` tickets with future departures (outbox job `TICKETS_RESIGN`, Planned week 3) and notify customers to refresh their ticket screen; counter staff reprint on request.
5. Re-sign outstanding parcel labels the same way (labels never authorise release, so this is lower priority).
6. Investigate how the key leaked (Secret Manager access logs).

---

## 8. Webhook verification and replay prevention

Endpoint `POST /v1/payments/webhooks/{provider}` (ADR 0009). Order of checks:

1. Method POST only; `Content-Type` as the provider documents; body ≤ 64 KiB; unknown provider → 404; MOCK provider → 404 in production.
2. Verify signature on `req.rawBody` (never on re-serialised JSON): HMAC-SHA256 with the provider secret; compare with `crypto.timingSafeEqual` after checking equal lengths; accept the current and the previous secret version during rotation. Failure → 401 `WEBHOOK_SIGNATURE_INVALID`, log a security event (no body), increment the `webhook_signature_failures` metric.
3. Timestamp header within ±5 minutes of server time (reject older and implausibly future values) → else 409 `WEBHOOK_REPLAYED`. Where a provider has no signed timestamp, rely on step 4 plus step 6.
4. `create()` `paymentWebhooks/{provider}__{providerEventId}` with `payloadSha256` and a redacted payload. If it exists → 200 `duplicate`, no processing.
5. In a transaction: look up the payment by our `paymentReference` (never by a provider-supplied amount); amount and currency must equal our record, else payment → exception path, no tickets; apply `PAYMENT_TRANSITIONS`; issue tickets; ledger; outbox.
6. Defence against a leaked webhook secret: for providers that support it, confirm SUCCESSFUL with a server-to-server status query before issuing tickets (recommended; decide per provider in Week 3).
7. Optional IP allow-listing if the provider publishes stable ranges (Cloud Functions cannot enforce this natively; check `x-forwarded-for` as a signal, not as the control).
8. Always 200 after durable receipt; processing failures are retried by `payments-reconcilePending`.

Tests (emulator, Week 3): bad signature, wrong secret, truncated body, timestamp skew, duplicate delivery, delayed delivery after hold expiry, amount mismatch, currency mismatch, unknown reference.

---

## 9. Rate limiting and abuse controls

Firebase has no built-in per-user rate limiter for callables, so limits are layered:

1. **App Check** on all callables (deployed): blocks most scripted traffic that does not run our apps. Not a rate limit by itself.
2. **Per-uid / per-key counters in Firestore** (`rateLimits/{bucketKey}`, server-only, TTL on `expiresAt`): fixed-window counters updated in a transaction (`windowStart`, `count`). Keys hash user-supplied values with `RATE_LIMIT_PEPPER` so raw IPs and phone numbers are not stored. A shared helper `lib/rate-limit.ts` (Planned week 2) with `RATE_LIMITED` errors. Because each bucket is one document, a single abusive key is limited to ~1 write/s naturally (contention), which is acceptable.
3. **Business limits:** `maxActiveHoldsPerUser` (2), ≤ 6 seats per hold, hold expiry 10 min (extend once to 15), OTP 5 attempts + lock, 3 OTP resends/day, offline sync ≤ 200 events, location batches ≤ 120 points, pagination ≤ 100.
4. **Public endpoints:** `trips-searchTrips` and `parcels-trackParcel` are PUBLIC: per hashed IP (e.g. 60/min search, 20/min tracking) and per tracking number (e.g. 30/hour) buckets; responses contain no PII; NOT_FOUND for unknown references with uniform timing. Public Firestore reads (trips, seats, `tripLocations`) are protected by App Check enforcement for Firestore (Planned week 6) and by billing alerts; there is no per-IP limit on direct Firestore reads (accepted risk at pilot scale).
5. **Lookup endpoints:** `bookings-lookupBooking`, `ticketing-retrieveTickets`: per uid (10/hour) and per reference (5/hour), verified phone must match.
6. **Auth:** Google-managed limits on phone OTP; SMS region allow-list `ZM`; enable Identity Platform abuse protections.
7. **Cost ceilings:** `maxInstances` (10 default), budget alerts at 50/80/100 %, alert on function invocation spikes (Week 6).

Cloud Armor is not available in front of callables without an external HTTPS load balancer; revisit if abuse appears.

---

## 10. Personal data and Zambia's Data Protection Act 2021 (considerations)

These are design considerations for legal review, not compliance claims. The Data Protection Act No. 3 of 2021 and regulations issued under it should be reviewed by Zambian counsel before the pilot handles real customer data.

**Personal data processed:** customer phone numbers, names, emails (optional); passenger names (including children: `isChild`); booking history; payer MSISDN; parcel sender/recipient names and phones; collector names, ID type and last 4 digits, signature images; staff names, phones, emails; crew device ids and bus locations during trips (crew location is personal data of the crew while on duty); IP-derived hashes in rate limits.

**Considerations:**

- **Registration:** the Act provides for registration of data controllers/processors with the Data Protection Commission. Determine whether the platform, each operator, or both must register, and the controller/processor split between platform and operators (operators likely controllers of their passengers' data; platform likely processor for operator data and controller for customer accounts). Data processing agreements with operators (Planned week 6).
- **Lawful basis and notice:** privacy notice in customer-web and at counters (contract performance for bookings; legitimate interest/legal obligation for financial records); consent for marketing (none in MVP 1).
- **Minimisation (implemented by design):** no PII in seat docs, QR payloads, public tracking or `tripLocations`; collector ID stored as last 4 only; passenger phones optional; logs redacted.
- **Retention:** per `docs/DATA_OPERATIONS.md` §5. Financial records permanent (accounting/tax law), PII inside them anonymised after the statutory period (period to be confirmed by counsel).
- **Subject rights:** access (export of `users`, bookings, tickets, parcels by uid/phone), rectification (`auth-updateMyProfile`), erasure (anonymise `users` and PII fields; keep uid and financial amounts), objection. Process via a support case with identity verification; target response time to be set with counsel (Planned week 6).
- **Children:** passengers may be children; data is entered by the booking adult; collect only name and seat.
- **Security safeguards:** this document; encryption at rest and in transit is provided by Google Cloud.
- **Breach notification:** the Act requires notifying the Data Protection Commissioner and, in some cases, data subjects, within the timeframe it prescribes; the incident runbook (§15) includes this step. Confirm the exact deadline with counsel.
- **Cross-border transfer and localisation:** Firestore, Storage and Functions run in `africa-south1` (Johannesburg, South Africa), scheduled jobs in `europe-west1`, and Firebase Auth/Identity Platform stores user records in Google's global infrastructure. All of these are transfers outside Zambia. The Act contains conditions on cross-border transfers and powers to require certain categories of data to be processed in Zambia. **A legal review must confirm before production that this hosting is permissible** (ARCHITECTURE.md open question 1). Mitigations if required: keep Auth records minimal (phone/email only), avoid sensitive personal data, record transfer safeguards in DPAs, or plan a Zambia-hosted data store for specific categories.
- **Processors:** Google (Firebase), SMS/WhatsApp providers, payment providers, map tile provider (receives IPs/viewports, no PII). Record each in a processor register (Planned week 6).

---

## 11. PCI DSS scope

- Bus-It never receives, stores, processes or transmits card PAN, CVV/CVC, track data or PINs, nor mobile-money PINs (CLAUDE.md rule 13).
- Card payments (when added) use the gateway's **hosted payment page or redirect**; our pages never render card fields. Target scope is that of SAQ A (to be confirmed with the acquirer/gateway); no iframe of card fields served from our origin unless the gateway documents SAQ A eligibility for it.
- Mobile money: the customer approves on their handset (USSD/STK push); we send only MSISDN and amount.
- Requirements that still apply: TLS everywhere, integrity of the pages that redirect to the gateway (CSP, SRI for third-party scripts, change monitoring of payment pages), webhook verification, no card data in logs (redact keys `pan`, `card`, `cvv`), quarterly review of gateway integration.
- Schemas must never add card-number or PIN fields; reviewers reject any such field.

---

## 12. Logging rules

1. Use `ctx.log` / `createLogger` (structured, correlation id). No `console.*` (ESLint `no-console`).
2. **Never log:** ID tokens, App Check tokens, refresh tokens, QR tokens, label tokens, signed URLs, OTPs or OTP hashes, secrets, webhook raw bodies or signatures, full phone numbers, emails, names, addresses, ID numbers, MSISDNs, push tokens, request bodies of callables. Log ids (`bookingId`, `paymentId`, uid) instead.
3. `redact()` is a safety net, not a licence to log objects: pass only the fields you need.
4. Errors: log `appCode`, error class and stack; never `err.message` from third-party SDKs without redaction (they can echo input).
5. Audit entries carry redacted `before/after`; record field names changed rather than PII values where possible.
6. Log retention: default buckets 30 days; audit bucket locked (retention ≥ 7 years target); access to logs limited to DevOps/Security (logs are personal data too).
7. Security events to log (as `warn` with `security: true`): auth failures (UNAUTHENTICATED, STALE_CLAIMS, MFA_REQUIRED, ACCOUNT_INACTIVE), TENANT_MISMATCH, PERMISSION_DENIED, webhook signature failures, replay rejections, OTP lockouts, rate-limit hits, QR_INVALID / unknown kid, MOCK_PROVIDER_FORBIDDEN. Log-based metrics and alerts on these (Week 6).

---

## 13. Backup and recovery

Operational detail lives in `docs/DATA_OPERATIONS.md` §6 (DevOps). Security requirements:

- **PITR** enabled on production Firestore (7 days). Restores go to a new database, never in place.
- **Scheduled backups/exports** daily to a dedicated bucket in `africa-south1` (residency), with object versioning, a retention policy (bucket lock for financial/audit exports), uniform bucket-level access, and IAM limited to the backup service account and DevOps break-glass group. Backup bucket in a separate project is preferred so a compromised app project cannot delete backups.
- **Auth export** (`firebase auth:export`) contains password hashes and phone numbers: encrypt (CMEK or client-side), store in the backup project, restrict access, retention ≤ 3 months.
- **Restore drills** quarterly and before the pilot (Week 6): restore into a scratch database, verify ledger totals against `dailyStats` and settlement statements, verify rules deploy.
- **Rules and indexes** are in git; a restore must redeploy them before traffic.
- **Audit log bucket** is the authoritative copy if Firestore `auditLogs` is lost or tampered with.

---

## 14. Dependency and supply-chain scanning

| Control                                                                                                | Scope                      | Status                 |
| ------------------------------------------------------------------------------------------------------ | -------------------------- | ---------------------- |
| `npm ci` with committed `package-lock.json`                                                            | all JS workspaces          | Implemented (lockfile) |
| `npm audit --omit=dev --audit-level=high` fails CI; full `npm audit` reported                          | all workspaces             | Planned week 1 (CI)    |
| Dependabot: `npm` (root), `github-actions`, `pub` (`apps/crew-mobile`), weekly; security updates daily | repo                       | Planned week 1         |
| CodeQL (`javascript-typescript`, default + security-extended queries) on PRs and weekly                | repo                       | Planned week 1         |
| GitHub secret scanning + push protection                                                               | repo                       | Planned week 1         |
| Pin GitHub Actions by commit SHA; least-privilege `permissions:`                                       | CI                         | Planned week 1         |
| OSV-Scanner for Dart/Flutter (`pubspec.lock`)                                                          | crew app                   | Planned week 4         |
| SBOM (`npm sbom --sbom-format cyclonedx`) attached to releases                                         | functions bundle, web apps | Planned week 6         |
| Rules tests in CI (needs Java in the runner)                                                           | `tests/rules`              | Planned week 1 (CI)    |
| Review of new dependencies (licence, maintenance, install scripts)                                     | PR template checklist      | Planned week 1         |

---

## 15. Incident response outline

**Roles:** Incident lead (Security Engineer), Ops (DevOps), Comms (product owner), Legal/DPO contact, Payments liaison. Contact list kept outside the repo.

**Severity:** Sev-1 = confirmed data breach, key/secret compromise, fraudulent ticket issuance or money loss, platform-wide outage on a travel day. Sev-2 = single-tenant compromise, sustained abuse, partial outage. Sev-3 = vulnerability without evidence of exploitation.

**Steps:**

1. **Detect:** alerts (§12 security events, budget, error rates), operator/customer reports, provider notices.
2. **Triage (≤ 30 min for Sev-1):** open an incident doc, assign lead, preserve evidence (export relevant logs and `auditLogs`; snapshot via PITR timestamp).
3. **Contain (pre-approved actions):**
   - Compromised account: `operators-deactivateEmployee` / `auth-deactivatePlatformUser` (disables user, revokes tokens, cv bump: effective on the next request).
   - Compromised tenant: `operators-suspendOperator`, or deactivate the operator and its employees.
   - Payment fraud: remove the provider from `config/platformSettings.enabledPaymentProviders`; rotate its webhook secret; pause reconciliation job if it amplifies damage.
   - Key compromise: §7.3. Secret leak: add new secret version, redeploy, disable old version.
   - Abuse: tighten rate limits, enable Firestore/Storage App Check enforcement, lower `maxInstances`.
   - Last resort: deploy deny-all `firestore.rules`/`storage.rules` (kept as `rules/lockdown/*.rules`, Planned week 6) — callables keep working through the Admin SDK.
4. **Eradicate:** fix root cause, patch, rotate credentials touched by the attacker.
5. **Recover:** restore data from PITR/backups if needed (§13), reconcile ledger, re-issue tickets/labels, monitor.
6. **Notify:** Data Protection Commissioner and affected data subjects per the Act (confirm deadline with counsel); affected operators; payment providers/acquirer for payment incidents; law enforcement for fraud.
7. **Post-incident review** within 5 working days: timeline, root cause, actions, update this document and tests.

---

## 16. Per-milestone security checklist

Week numbers follow `docs/ROADMAP.md`.

### Week 1 — Foundation

- [x] `firestore.rules` and `storage.rules`: default deny, no client writes, tenant/role/session/MFA checks (this change)
- [x] Rules tests written (`tests/rules`); **not yet executed (Java missing)**
- [ ] Rules tests executed in CI with emulator (needs Java in runner)
- [ ] Fix D-1 (BUSIT_ENV fail-open) and D-2 (MFA param in production) before any staging deploy
- [ ] Identity Platform: TOTP enabled, password policy, email enumeration protection, SMS region policy `ZM`
- [ ] Bootstrap script for the first super admin (audited, refuses if one exists)
- [ ] Operators/employees callables: assignable roles, last-admin guard, cv bump + revoke on every role/status change, audit in-transaction
- [ ] Callables accepting Storage paths validate tenant prefix and object metadata
- [ ] CI: `npm audit`, CodeQL, Dependabot, secret scanning, Actions pinned by SHA
- [ ] Web apps: CSP and security headers baseline; privileged apps require MFA before attaching listeners
- [ ] Staging project separate from dev; no shared secrets

### Week 2 — Booking engine

- [ ] Seat inventory transactions + concurrency tests (exactly one winner)
- [ ] Hold limits, per-uid and per-IP rate limit helper (`rateLimits`, peppered hashes)
- [ ] Amounts computed server-side only; passengers match held seats; verified phone check
- [ ] Counter flows require open shift; agent-web session persistence = session, sign-out on shift close
- [ ] Tests: cross-tenant hold/booking access → NOT_FOUND/TENANT_MISMATCH

### Week 3 — Payments, ticketing, boarding

- [ ] Webhook verification per §8 with tests (duplicate, delayed, mismatch, bad signature, skew)
- [ ] Mock provider guarded; production registry excludes MOCK; `isMock` flagged
- [ ] QR keys in Secret Manager; `config/qrPublicKeys`; rotation script and runbook dry-run in staging
- [ ] Ledger append-only; refunds ≤ paid; approver ≠ requester
- [ ] Ticket PDFs only via 15-minute signed URLs; reprints audited
- [ ] Boarding single-use transaction; wrong-trip and duplicate-scan tests

### Week 4 — Tracking and crew app

- [ ] Device registration; offline manifest validity window; manifest signature verification on device
- [ ] Location plausibility checks; public latest-fix doc without crew identity
- [ ] Android App Check (Play Integrity); app-private storage for sqflite; no PII in device logs
- [ ] OSV-Scanner for Dart

### Week 5 — Parcels

- [ ] OTP: HMAC with pepper, 5 attempts, lock, 72 h, 3 resends/day; tests
- [ ] Duplicate collection prevented (`create()`); evidence uploads create-only (rules done)
- [ ] Public tracking: no names/phones; per-IP and per-reference limits; uniform NOT_FOUND
- [ ] SMS sender registration; SMS content free of PII beyond the recipient's own data

### Week 6 — Pilot readiness

- [ ] App Check enforcement on Firestore and Storage
- [ ] Audit log sink to retention-locked bucket; log-based security metrics and alerts
- [ ] PITR, scheduled backups/exports, restore drill executed and documented
- [ ] CSV export formula-injection escaping; export audit
- [ ] Penetration test / independent review of rules and callables (external if budget allows)
- [ ] Privacy notice, DPA with operators, processor register, subject-rights procedure, legal review of hosting (§10)
- [ ] MFA reset procedure; break-glass accounts documented and tested
- [ ] Lockdown rules prepared; incident contacts confirmed; tabletop exercise
- [ ] Re-map §5 to ASVS 5.0; update statuses; still no compliance claims

---

## 17. Known defects and open risks

### 17.1 Defects in `functions/src/lib` (reported to the backend lead; not fixed by the Security Engineer)

| Id  | Location                                                                                    | Defect                                                                                                                                                                                                                                                                                                                            | Fix                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-1 | `functions/src/lib/config.ts:17-20` (BUSIT_ENV default) and `:30-39` (`currentEnvironment`) | `BUSIT_ENV` defaults to `'local'`. A deployed production project whose id does not end in `-prod` and has no `BUSIT_ENV` set resolves to `local`, so `isProduction()` is false: MOCK payments and `devOnly` callables (`payments-mockCompletePayment`) would work in production. Fail-open.                                       | In `currentEnvironment()`, after the emulator check: `if (raw === 'local') return 'production'; // 'local' is only valid inside the emulator`. Better: no default (`defineString('BUSIT_ENV')` with `input: {select: ...}`) so deploys fail without it, and add the real production project id to an explicit allow-list.  |
| D-2 | `functions/src/lib/with-auth.ts:82`                                                         | `requireStaffMfa` comes from the `REQUIRE_STAFF_MFA` param; a misconfigured `false` disables MFA for privileged roles in any deployed environment.                                                                                                                                                                                | `requireStaffMfa: isEmulator() ? false : isProduction() ? true : REQUIRE_STAFF_MFA.value()`; log a startup warning when it is false outside the emulator. (Rules enforce MFA independently for direct reads.)                                                                                                              |
| D-3 | `functions/src/lib/auth-context.ts:82-101`                                                  | Operator status is not checked for staff. Staff of a DEACTIVATED or PENDING operator pass the wrapper; every service must remember to check `OPERATOR_NOT_ACTIVE`.                                                                                                                                                                | Load `operators/{operatorId}` in `resolveAuth` for operator roles (one extra read, can be cached per instance for 30 s) and expose `operatorStatus` on `AuthContext`; reject DEACTIVATED/PENDING_APPROVAL with `ACCOUNT_INACTIVE` in `buildAuthContext`; services check SUSPENDED for sales/scheduling. Mirrors the rules. |
| D-4 | `functions/src/lib/logger.ts:17-35` (`SENSITIVE_KEY`, `redact`)                             | (a) Phone numbers/emails embedded inside longer strings are not masked (the regex is anchored `^...$`); (b) names are not redacted (`fullName`, `collectorName`, `contact`, `sender`, `recipient`, `passengers`, `displayName`), nor `address`, `tpin`, `idLast4`, `url` (signed URLs), `cvv`/`pan`.                              | Add keys: `/phone                                                                                                                                                                                                                                                                                                          | msisdn | email | otp | pin | password | secret | token | signature | authorization | idnumber | idlast4 | name | address | contact | sender | recipient | passenger | collector | tpin | url | pan | cvv | card | cookie/i`(accept over-redaction of e.g.`stationName`), and mask substrings: `value.replace(/\+\d{8,15}/g, m => m.slice(0,4)+'****'+m.slice(-2)).replace(/[^\s@]+@[^\s@]+/g, '[email]')`. |
| D-5 | `functions/src/lib/with-auth.ts:145-153`                                                    | Unknown errors are logged with `err.message` and `err.stack`; third-party/SDK messages can echo input (phone numbers, provider payloads). `redact` only masks whole-string E.164 values (see D-4).                                                                                                                                | Pass `err.message` through the substring redaction from D-4; for `AppError` log `code` + `meta` keys only.                                                                                                                                                                                                                 |
| D-6 | `functions/src/lib/with-auth.ts:134-141`                                                    | In production an output that fails the output schema is still returned unmodified, so a handler that accidentally returns extra fields (e.g. PII, `qrToken`) leaks them (API3 BOPLA). On success the parsed (stripped) value is not used either.                                                                                  | Return `out.data` when `out.success`; when it fails in production, throw `INTERNAL` (fail closed) or at least return `out.data` of a `.strip()` parse; alert on the warning.                                                                                                                                               |
| D-7 | `functions/src/lib/idempotency.ts:73-84`                                                    | Stored `response` is kept 24 h in `idempotencyKeys` and may contain `qrToken`s or PII; acceptable because the collection is server-only (rules deny all), but note it for DPA retention. Also `JSON.parse(JSON.stringify())` turns Timestamps into `{_seconds,_nanoseconds}`, so replayed responses may fail the output contract. | Keep the collection server-only (done); store only ids in `response` for callables returning tokens and re-read on replay, or serialise Timestamps to ISO strings consistently.                                                                                                                                            |

No defect found in `audit.ts` (append-only `create()`, redacted before/after, in-transaction) or `runtime.ts`. `errors.ts:62` returns `meta` to clients: services must never put PII or internal ids of other tenants in `meta` (review rule).

### 17.2 Schema / contract observations

| Id   | Location                                                                                  | Observation                                                                                                                                                                                                                                 | Recommendation                                                                                                                                                                                                                 |
| ---- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-8  | `docs/DATABASE_SCHEMA.md:124` (`trips` fields)                                            | Public trip docs (readable when `isPublic`) carry `driverUid`, `conductorUid`, `crewUids` and `offlineScanner {deviceId, uid}`. Rules cannot hide fields. Staff uids and device ids become public (enumeration/targeting of crew accounts). | Move crew and offline-scanner fields to a staff-only doc (e.g. `trips/{id}/private/ops` or `tripOps/{id}`), or a public projection `publicTrips/{id}`. Until then, uids are not secrets, but the exposure is an accepted risk. |
| D-9  | `docs/DATABASE_SCHEMA.md:224` (`tripLocations`)                                           | Public latest-fix doc carries `deviceId` and `batteryPct`.                                                                                                                                                                                  | Drop `deviceId`/`batteryPct` from the public doc (keep them in history, which is staff-only).                                                                                                                                  |
| D-10 | `docs/DATABASE_SCHEMA.md:284` (`auditLogs` read: platform)                                | Rules deny all direct reads (stricter) so reading audit logs is always audited via `audit-queryAuditLogs`.                                                                                                                                  | Update the schema's Reader column to "via callable only".                                                                                                                                                                      |
| D-11 | `docs/DATABASE_SCHEMA.md:182` (`tickets` read: staff(op)), `:238` (parcels: crew of trip) | Rules narrow these: conductors and drivers do not read `tickets`/`parcels` directly (manifests via callables), because rules cannot evaluate "crew of `resource.data.tripId`" for list queries.                                             | Update the schema/API §4 to match.                                                                                                                                                                                             |
| D-12 | `docs/DATABASE_SCHEMA.md:79` (operators "public fields")                                  | No public operator profile document exists; rules keep `operators` non-public (it holds TPIN, registration number, contacts).                                                                                                               | If customer-web needs an operator page, add `operatorProfiles/{id}` (public, no contacts beyond support phone) written by functions.                                                                                           |
| D-13 | `tickets.qrToken`                                                                         | Office staff with ticket read can copy any customer's QR token. Single-use boarding limits the damage.                                                                                                                                      | Accepted; audit reprints; consider reading QR only via `ticketing-getTicket`.                                                                                                                                                  |

### 17.3 Open risks

1. **Rules tests not executed.** Java is not installed; `tests/rules` has never run against the emulator. Until it runs green in CI, AC-15 is not met.
2. **Data residency** (§10): hosting outside Zambia pending legal review.
3. **Direct public Firestore reads** (trips, seats, `tripLocations`) have no per-IP rate limit; App Check enforcement on Firestore is not yet on.
4. **SMS OTP** for customers and crew is vulnerable to SIM swap; crew identity relies on device registration and assignment checks.
5. **Live payment providers** are not integrated; webhook formats (signature/timestamp) are unknown until specs arrive, so §8 may need provider-specific changes.
6. **One role per account**; staff who need two roles hold two accounts (more credentials to protect).
7. **Rules cannot see permission revokes**: a staff member whose `booking:read` (etc.) is revoked can still read directly via Firestore until the role changes. Mitigation: read sensitive collections only through callables if revocation must be immediate.
8. **Firestore rules MFA check** depends on the `firebase.sign_in_second_factor` token field; the Auth emulator does not support TOTP, so local direct-read testing of privileged roles needs an SMS second factor or callable reads.
9. **Signed URLs** for PDFs/CSVs are bearer links for 15 minutes.
