# @bus-it/functions

Cloud Functions for Firebase (2nd gen, Node 22) for Bus-It. Layout: `src/lib` (wrapper, auth context, audit, idempotency, store/auth ports), `src/modules/<module>/{handlers,service,index}.ts`. Services depend on the `Store`/`AuthAdmin` ports (`src/lib/store.ts`, `auth-admin.ts`), so they are unit-tested with in-memory fakes (`test/helpers/memory.ts`).

## Commands (from the repo root)

`npm run build`, `npm run typecheck`, `npm test`, `npm run lint`.

## Bootstrapping the first PLATFORM_SUPER_ADMIN

There is deliberately no endpoint for this (docs/adr/0005). A project owner runs an Admin SDK script once:

```bash
# Application Default Credentials with Firestore + Auth admin rights on the project
gcloud auth application-default login
cd functions
npm run bootstrap:super-admin -- --project busit-zm-dev --email you@example.com --name "Your Name"
```

It creates (or reuses a role-less) Auth user, writes `users/{uid}` (role `PLATFORM_SUPER_ADMIN`, `claimsVersion` 1), an `auditLogs` entry (`auth.bootstrapSuperAdmin`, actor `system:bootstrap`), sets claims `{role, cv}`, revokes tokens and prints a single-use password-setup link (a secret: do not paste it into chat or tickets). It refuses to run when an ACTIVE super admin already exists; further platform users are created with the `auth-createPlatformUser` callable. The role requires a TOTP second factor, enrolled at first sign-in. Against the emulators set `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` first.

## Tests

- `npm test -w @bus-it/functions`: unit tests (no emulator, no Java).
- `npm run test:integration -w @bus-it/functions`: `test/integration/*` emulator tests, excluded from the default run and **not executed yet** (Java missing). Run inside `npx firebase-tools emulators:exec --only firestore,auth "npm run test:integration -w @bus-it/functions"`. Without `FIRESTORE_EMULATOR_HOST` they are skipped.
