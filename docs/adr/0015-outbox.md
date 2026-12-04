# ADR 0015: Transactional outbox via Firestore triggers

**Status:** Accepted

## Decision

Business transactions write `outboxEvents/{id}` (type, aggregate, payload, correlationId) alongside the state change. A Firestore `onDocumentCreated` trigger (`notifications-processOutboxEvent`, africa-south1) dispatches each event: notifications (SMS/push/WhatsApp via provider interfaces), `dailyStats` increments, cascades (trip cancelled → cancel tickets, request refunds). Handlers are idempotent (keyed by event id). Failures increment `attempts` and are retried by a scheduled sweep with backoff; after 8 attempts the event is FAILED and alerted. TTL removes PROCESSED events after 30 days.

## Consequences

- Side effects never run unless the business change committed, and never block the user's transaction.
- Eventarc triggers are at-least-once; idempotent handlers are mandatory.
