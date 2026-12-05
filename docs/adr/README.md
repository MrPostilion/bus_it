# Architecture Decision Records

Format: Status / Context / Decision / Consequences. Superseding an ADR means adding a new one that says so; do not rewrite accepted ADRs.

| #    | Title                                                                                                       | Status   |
| ---- | ----------------------------------------------------------------------------------------------------------- | -------- |
| 0001 | [Firebase as the MVP 1 platform](0001-firebase-platform.md)                                                 | Accepted |
| 0002 | [Cloud Functions 2nd gen modular monolith and region](0002-functions-modular-monolith-and-region.md)        | Accepted |
| 0003 | [Firestore as authoritative seat inventory](0003-firestore-seat-inventory.md)                               | Accepted |
| 0004 | [Server-only writes; security rules as defence in depth](0004-server-only-writes.md)                        | Accepted |
| 0005 | [Auth, custom claims and tenancy](0005-auth-claims-tenancy.md)                                              | Accepted |
| 0006 | [Real-time via onSnapshot; geohash for geo](0006-realtime-and-geo.md)                                       | Accepted |
| 0007 | [Money in ngwee; append-only ledger](0007-money-and-ledger.md)                                              | Accepted |
| 0008 | [Ed25519 signed QR tokens with key ids](0008-qr-tokens.md)                                                  | Accepted |
| 0009 | [Payment provider abstraction, webhooks, idempotency](0009-payments.md)                                     | Accepted |
| 0010 | [Frontend monorepo and Flutter crew app](0010-frontends.md)                                                 | Accepted |
| 0011 | [Shared contract package](0011-shared-contract.md)                                                          | Accepted |
| 0012 | [Firebase Emulator Suite for local development](0012-local-dev-emulators.md)                                | Accepted |
| 0013 | [Observability: structured logs, correlation ids, audit sink](0013-observability.md)                        | Accepted |
| 0014 | [Uniqueness and human references](0014-uniqueness-keys.md)                                                  | Accepted |
| 0015 | [Transactional outbox via Firestore triggers](0015-outbox.md)                                               | Accepted |
| 0016 | [Bundle functions with esbuild for deployment](0016-functions-bundling.md)                                  | Accepted |
| 0017 | [Offline boarding: one designated device, signed manifest](0017-offline-boarding.md)                        | Accepted |
| 0018 | [Branding and configurable application name](0018-branding.md)                                              | Accepted |
| 0019 | [Schedule-conflict prevention with per-resource locks](0019-schedule-locks.md)                              | Accepted |
| 0020 | [Payment integrity, exceptions, refund reservations and settlements](0020-payment-integrity-and-refunds.md) | Accepted |
| 0021 | [Fail-closed environment guard and bound secrets](0021-environment-guard-and-secrets.md)                    | Accepted |
