# CLAUDE.md — permanent instructions for agents working on Bus-It

Bus-It is a multi-tenant bus ticketing and parcel platform for Zambia (MVP 1 pilot). Product brief: `docs/MASTER_PROMPT.md`. **Stack override: Firebase for everything** (ADR 0001). Read `docs/ARCHITECTURE.md` before changing anything structural.

## Stack

- Backend: Cloud Functions for Firebase 2nd gen, TypeScript, Node 22, firebase-functions v7, firebase-admin v14, in `functions/`. Region `africa-south1`; scheduled functions `europe-west1` (no Cloud Scheduler in africa-south1).
- Database: Cloud Firestore Native mode (`africa-south1`). Storage: Cloud Storage for Firebase. Auth: Firebase Auth + Identity Platform (phone OTP; email+password+TOTP MFA for privileged staff).
- Shared contract: `packages/shared` (`@bus-it/shared`, TypeScript, Zod 4).
- Web: Next.js App Router, TypeScript, Tailwind, shadcn/ui, TanStack Query, React Hook Form + Zod, MapLibre (`apps/customer-web` PWA, `apps/operator-web`, `apps/agent-web`, `apps/platform-admin`).
- Mobile: Flutter (`apps/crew-mobile`): Riverpod, firebase_auth, cloud_firestore, cloud_functions, mobile_scanner, geolocator, sqflite.
- Local dev: Firebase Emulator Suite (needs Java JDK 11+; **Java is not installed on the original dev machine** — install it, do not assume it).

## Layout

```
packages/shared/src   enums, roles.ts (ROLE_PERMISSIONS), collections.ts, errors.ts, money.ts,
                      state-machines.ts, parcels.ts, time.ts, geo.ts, qr.ts, brand.ts,
                      types/documents.ts, schemas/*.ts, callables.ts (CALLABLES registry)
functions/src/lib     firebase.ts, config.ts, with-auth.ts (callable()), auth-context.ts,
                      errors.ts, logger.ts, audit.ts, idempotency.ts, ids.ts, clock.ts
functions/src/modules/<module>/{handlers,service,repository,index}.ts   (16 modules)
apps/*                web apps (npm workspaces) + crew-mobile (Flutter, not a workspace)
docs/                 ARCHITECTURE, REQUIREMENTS, DATABASE_SCHEMA, API_SPECIFICATION, adr/, brand/
firebase.json, .firebaserc (dev: busit-zm-dev, prod: busit-zm-prod), firestore.rules, storage.rules, firestore.indexes.json
```

## Commands (run from repo root)

| Purpose                         | Command                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------- |
| Install                         | `npm install`                                                                    |
| Build shared + functions bundle | `npm run build`                                                                  |
| Tests (all workspaces)          | `npm test`                                                                       |
| Shared tests only               | `npm test -w @bus-it/shared`                                                     |
| Functions tests only            | `npm test -w @bus-it/functions`                                                  |
| Type-check                      | `npm run typecheck`                                                              |
| Lint / format                   | `npm run lint`, `npm run format` (check: `npm run format:check`)                 |
| Emulators (needs Java)          | `npm run emulators` (or `npx firebase-tools emulators:start`)                    |
| Deploy functions (DevOps only)  | `npx firebase-tools deploy --only functions` (predeploy builds `functions/dist`) |

Functions are bundled by esbuild into `functions/dist` (shared + zod inlined; ADR 0016). Rebuild before running emulators.

## Non-negotiable rules

1. **Clients never write** inventory, holds, bookings, tickets, payments, refunds, ledger, settlements, audit, boarding, parcel status/events/collections, OTPs, idempotency, outbox or uniqueness docs. All sensitive writes go through callables defined with `callable(name, handler)` from `functions/src/lib/with-auth.ts`. Rules are defence in depth, not the enforcement.
2. **Tenancy:** the tenant comes from token claims (`resolveTenant` / `requireTenant`), never from payloads. Platform roles may pass `targetOperatorId`; that is cross-tenant and must be audited. Other tenants' documents return `NOT_FOUND` (`assertCanAccessTenant`). Every tenant-owned document has `operatorId`.
3. **Claims** (`{role, operatorId, cv}`) are set only by backend functions; bump `users.claimsVersion` and revoke tokens on any role/operator/status change. Permissions come from `ROLE_PERMISSIONS` + user overrides, never from claims.
4. **Money:** integer ngwee only (`*Minor` fields, `currency: 'ZMW'`), helpers in `packages/shared/src/money.ts`. No floats, no `toFixed` maths. Ledger entries are append-only (`create()`), corrections are reversing entries.
5. **Time:** store UTC (Timestamp / ISO with offset); display Africa/Lusaka (`formatLusaka`, `lusakaDateKey`).
6. **Inventory:** seat changes only inside Firestore transactions on `trips/{tripId}/seats/{seatLabel}`; an expired HELD seat counts as available inside the transaction. Never rely on the sweeper for correctness.
7. **State machines:** change statuses only via `assertTransition` with the tables in `state-machines.ts`.
8. **Uniqueness:** `uniqueKeys/{kind}__{scope}__{value}` created with `tx.create()` in the owner's transaction.
9. **Idempotency:** callables marked `KEY` in `CALLABLES` must use `runIdempotentTransaction`.
10. **Audit:** callables marked `audited` call `writeAudit(..., tx)` inside the same transaction.
11. **Never mark mocks production-ready.** Mock payment/SMS/WhatsApp/GPS adapters must call `assertNotProduction()` and say "MOCK — not for production" in code and docs. Never simulate successful production payments. Tickets are issued only after verified provider confirmation or authorised counter cash.
12. **Secrets** only via `defineSecret` (Secret Manager). Never commit secrets, `.env`, service-account JSON or keys.
13. **PII:** none in seat docs, QR payloads, `tripLocations`, public tracking, logs (use `redact`). Never store PAN, CVV or mobile-money PINs.
14. Do not claim compliance (OWASP ASVS, Zambia Data Protection Act) without formal verification.

## Conventions

- Callable names `<module>-<action>`; the name, access, schemas and idempotency live in `CALLABLES` (`packages/shared/src/callables.ts`). Add the registry entry and Zod schemas first, then the handler. Inputs use `z.strictObject`.
- Module structure: thin `handlers.ts` → pure `service.ts` (inject repositories and `Clock`) → `repository.ts` (own collections only). Cross-module calls through service exports only.
- Errors: throw `AppError(AppErrorCode.X, message, meta?)`; never throw raw `HttpsError` from services. Clients branch on `details.appCode`.
- Logging: `ctx.log` (structured, carries correlationId); no `console.*`.
- Collection names from `Collections` / `Subcollections`; never string literals.
- Firestore transactions: all reads before writes; keep them small; side effects (SMS, PDFs, stats) via `outboxEvents`.
- Adding a query = adding its composite index to `firestore.indexes.json` in the same change.
- Any change to `packages/shared` is an API change: update `docs/API_SPECIFICATION.md` / `docs/DATABASE_SCHEMA.md` in the same change. Significant decisions get a new ADR in `docs/adr/` (never rewrite accepted ADRs; supersede them).
- Keep the Flutter app's mirrored enums, error codes and QR format in sync with `packages/shared`.
- Prettier + ESLint must pass; TypeScript strict, `noUncheckedIndexedAccess`.

## Branding

- Brand: **Bus-It**. Official logo: `docs/brand/bus-it-logo.png` (navy/white coach, green swoosh, wordmark "busit": "bus" navy, "it" green, on black). **Never edit or overwrite the PNG**; generate derived assets (favicons, PWA icons, Android launcher icons, print logos) inside each app.
- Every app uses this logo and palette: web app headers, favicons and PWA manifest icons, printed/PDF tickets, parcel labels, and the Flutter app (launcher icon, splash, theme).
- Palette tokens: `BRAND` / `BRAND_THEME` in `packages/shared/src/brand.ts` — navy `#0A1F4D` (primary), green `#1E9E1E` (accent), white, black. These hex values are **estimates** (`BRAND_COLOURS_ARE_OFFICIAL = false`) until the product owner supplies official values; do not hard-code hex values elsewhere — import the tokens (Flutter mirrors them in one theme file).
- The app name is configurable: read `config/platformSettings.appName` / `NEXT_PUBLIC_APP_NAME`, default `BRAND.name` ("Bus-It"). Never hard-code the name in logic (ADR 0018).
- Check WCAG AA contrast: navy text on black fails; use white/green on dark backgrounds.

## Tests (expected for every change)

- Pure logic (services, money, transitions, permissions, schemas): vitest unit tests, no Firebase.
- Emulator tests (Java required) for transactions, concurrency (parallel holds on one seat → exactly one wins), webhooks (duplicate, delayed, amount mismatch), tenant isolation (cross-tenant access → NOT_FOUND/TENANT_MISMATCH), QR signature/duplicate/wrong-trip scans, offline sync, GPS sync, invalid parcel transitions, duplicate collection, refunds, commissions, permission enforcement.
- Firestore rules tests with `@firebase/rules-unit-testing` (Security Engineer).
- Playwright e2e for web apps, Flutter tests for crew app, k6 load tests (Week 6).
- Run `npm run build && npm test && npm run lint` before declaring work done; report the exact results.

## Docs

| Doc                                                    | Purpose                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| `docs/MASTER_PROMPT.md`                                | Product brief (source of truth for requirements; do not edit)         |
| `docs/ARCHITECTURE.md`                                 | Components, flows, Firebase mapping, limitations, open questions      |
| `docs/REQUIREMENTS.md`                                 | FR/NFR ids traceable to the brief and acceptance criteria             |
| `docs/DATABASE_SCHEMA.md`                              | Every collection: fields, ids, access, indexes, uniqueness, retention |
| `docs/API_SPECIFICATION.md`                            | Every callable/endpoint: access, schemas, errors, idempotency         |
| `docs/adr/`                                            | Architecture decisions                                                |
| `docs/SECURITY.md`, `docs/ROADMAP.md`, `docs/TASKS.md` | Owned by Security Engineer / Planner                                  |
| `docs/CHECKLIST.md`                                    | Verified delivery ledger: what is done, with commands and results     |
| `docs/STATE.md`                                        | Session handoff: current state, blockers, how to resume               |

## Agent roles and models

| Role                                                               | Model  |
| ------------------------------------------------------------------ | ------ |
| Architect, Payment Engineer, Security Engineer                     | opus   |
| Planner, Backend, Frontend, Mobile, Database, QA, Reviewer, DevOps | sonnet |
| Explorer, Docs, Maintenance                                        | haiku  |

Commit only when asked. Do not install system software (e.g. Java) without the user's approval.
