# ADR 0001: Firebase as the MVP 1 platform

**Status:** Accepted (2026-12-04, product owner decision)

## Context

The brief (docs/MASTER_PROMPT.md §2) specifies Go, PostgreSQL/PostGIS, Redis, Docker, WebSockets and OpenTelemetry/Prometheus. The product owner overrode this: "use Firebase for everything for now". Every functional, integrity and security requirement still applies. The six-week pilot favours managed services with no servers to run.

## Decision

Build MVP 1 entirely on Firebase / Google Cloud managed services:

| Original                 | Firebase replacement                                                  | ADR        |
| ------------------------ | --------------------------------------------------------------------- | ---------- |
| Go REST API (Chi/Gin)    | Cloud Functions 2nd gen, TypeScript, callables + `onRequest` webhooks | 0002       |
| PostgreSQL               | Cloud Firestore (Native mode)                                         | 0003, 0005 |
| PostGIS                  | GeoPoint + geohash + haversine in code                                | 0006       |
| Redis seat locks         | Firestore transactions on per-seat docs                               | 0003       |
| WebSockets               | Firestore `onSnapshot`                                                | 0006       |
| Background workers       | Firestore triggers (outbox) + scheduled functions                     | 0015       |
| Docker Compose           | Firebase Emulator Suite                                               | 0012       |
| OpenAPI 3.1              | Zod schemas + callable registry in `packages/shared`                  | 0011       |
| slog / OTel / Prometheus | Cloud Logging structured logs; metrics deferred                       | 0013       |
| Cloudflare R2 / S3       | Cloud Storage for Firebase                                            | —          |
| Firebase Auth, FCM       | unchanged                                                             | 0005       |

## Consequences

- No relational constraints: referential integrity, uniqueness and transitions are enforced in services, inside transactions (0014, 0019).
- Reporting and ad-hoc analytics are weaker than SQL: mitigated by derived `dailyStats` docs and a planned BigQuery export (Week 6+).
- Vendor lock-in is accepted for the pilot; module boundaries and the shared contract keep an extraction path to Go/Postgres open (ARCHITECTURE.md §10).
