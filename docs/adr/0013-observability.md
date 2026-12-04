# ADR 0013: Observability — structured logs, correlation ids, audit sink

**Status:** Accepted

## Decision

- Structured JSON logs via `firebase-functions/logger`, wrapped by `lib/logger.ts`. Every entry carries `correlationId` (from `x-correlation-id` header when well-formed, else a new UUID), callable name, and uid/role/operatorId when known. `redact()` masks phone numbers, emails, OTPs, tokens and similar keys.
- Every error returned to clients includes `details.correlationId` for support.
- Audit entries are written to `auditLogs` (in the same transaction as the change) and mirrored to Cloud Logging with `audit: true`; a log sink routes them to a log bucket with a retention lock, so audit history survives even a Firestore deletion.
- Log-based metrics + alerting policies (Week 6): callable error rate, webhook signature failures, payment exceptions, hold-sweep lag, function cold starts.
- OpenTelemetry / Prometheus / Grafana are deferred.

## Consequences

- No distributed tracing beyond correlation ids in MVP 1.
