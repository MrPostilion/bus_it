# ADR 0004: Server-only writes; security rules as defence in depth

**Status:** Accepted

## Decision

- Clients never write inventory, holds, bookings, tickets, payments, refunds, ledger, settlements, audit, boarding, parcel status/events/collections, idempotency, outbox, uniqueness, claims-related user fields or location docs. Firestore rules deny these writes; all go through callables using the Admin SDK.
- Clients may read what rules allow: public trip and seat docs (`isPublic`), cities/stations, `tripLocations` of public trips, `config/qrPublicKeys` (staff), their own `users/{uid}`, bookings and tickets (`customerUid == auth.uid`), and tenant data for staff where `resource.data.operatorId == request.auth.token.operatorId` and the role permits.
- Client-writable documents are limited to: none in Week 1. (Push tokens and profile edits go through callables too.)
- Rules are defence in depth: every callable independently enforces auth, permission, tenant and state rules. The real rules are owned by the Security Engineer; the repo ships deny-all placeholders until then.
- Storage: operator logos public-read; parcel photos and collection signatures written by staff of the owning operator via rules that check claims; PDFs/CSVs served through short-lived signed URLs.

## Consequences

- More function invocations than a rules-only design (cost acceptable at pilot scale); one place to reason about integrity.
- Admin-SDK writes bypass rules, so service tests (not rules tests) prove tenant isolation of writes; rules tests prove read isolation.
