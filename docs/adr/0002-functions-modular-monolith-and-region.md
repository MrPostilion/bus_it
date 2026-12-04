# ADR 0002: Cloud Functions 2nd gen modular monolith and region

**Status:** Accepted

## Context

The brief requires a modular monolith with extractable modules. Firebase deploys individual functions; we want one codebase with clear module boundaries.

## Decision

- One functions codebase in `functions/` (TypeScript, Node 22, firebase-functions v7, firebase-admin v14), organised as `functions/src/modules/<module>/` for the 16 brief modules: auth, tenancy, operators, fleet, routes, trips, inventory, bookings, ticketing, payments, boarding, tracking, parcels, notifications, reporting, audit.
- Each module: `handlers.ts` (thin), `service.ts` (pure, unit-tested without Firebase, takes repositories + `Clock`), `repository.ts` (Firestore access for that module's collections only). Modules call each other only through service exports.
- Sensitive writes only through callables (`onCall`) built with `lib/with-auth.ts` `callable()`. Webhooks use `onRequest`. Deployed names are `<module>-<action>` (grouped exports) and must match `CALLABLES` in `packages/shared`.
- **Region:** `africa-south1` (Johannesburg) for callables, HTTP and Firestore triggers. It is listed for Cloud Functions for Firebase as "2nd gen only". Firestore database also in `africa-south1` (lowest latency to Zambia; triggers must be co-located with the database).
- **Scheduled functions run in `europe-west1`**: Cloud Scheduler is not offered in `africa-south1`, and `onSchedule` creates its Scheduler job in the function's region. Scheduled jobs (hold expiry sweep, payment reconciliation, reminders) tolerate the extra ~150 ms Firestore round trip.
- Global caps: `maxInstances: 10`, 256 MiB, 60 s timeout; raised per function when measured.

## Consequences

- `africa-south1` appears as Tier 2 pricing in the Cloud Run list (Firebase lists it under Tier 1); budget for Tier 2.
- Hold expiry correctness never depends on the scheduler (expired holds count as available inside transactions; ADR 0003), so a cross-region or delayed sweep is safe.
- Verify on first deploy that `onSchedule` in `europe-west1` deploys cleanly against an `africa-south1` database (open question in ARCHITECTURE.md).
