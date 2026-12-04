# ADR 0011: Shared contract package

**Status:** Accepted

## Decision

`packages/shared` (`@bus-it/shared`, ESM, Zod 4, no Firebase dependency) is the single source of truth for: enums (trip, seat, hold, booking, payment, refund, ticket, parcel statuses and more), roles, permissions and `ROLE_PERMISSIONS`, collection names, SDK-agnostic document interfaces, Zod input/output schemas for every callable, the `CALLABLES` registry (name → module, week, access, schemas, idempotency, audited), state-transition tables (`canTransition`, parcel/trip/payment/ticket/booking), money helpers, time helpers (Africa/Lusaka), geohash, QR token format, app error codes with HttpsError mapping, and brand tokens.

Rules: inputs use `z.strictObject` (unknown fields rejected); instants on the wire are ISO-8601 strings; money is integer minor units. Any change here is an API change and must update `docs/API_SPECIFICATION.md` / `docs/DATABASE_SCHEMA.md` in the same change. Week 2–6 schemas are marked DRAFT until their module is implemented.

## Consequences

- Functions validate exactly what clients validate. Output schemas are enforced strictly outside production (contract drift fails tests) and logged in production.
- This replaces OpenAPI 3.1 for callables; the one HTTP endpoint (webhooks) is documented in the API spec.
