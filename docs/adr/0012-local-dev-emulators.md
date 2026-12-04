# ADR 0012: Firebase Emulator Suite for local development

**Status:** Accepted

## Decision

Local development and integration tests use the Firebase Emulator Suite (Auth 9099, Functions 5001, Firestore 8080, Storage 9199, Eventarc 9299, Hosting 5000, UI 4000), configured in `firebase.json`, replacing Docker Compose. Seed/demo data (brief §26) is loaded by a script against the emulator. `npm run emulators` persists state in `.emulator-data/` (git-ignored).

**Prerequisite:** the Firestore and Storage emulators need a Java JDK 11+ (21 recommended) on PATH. **Java is not installed on the current development machine** — install a JDK (e.g. Temurin 21) before running emulators or emulator-backed tests. Unit tests (shared + functions service layer) do not need Java.

The Firebase CLI is used via `npx firebase-tools` or a global install; it is not a repo dependency.

## Consequences

- Concurrency, rules and integration tests run in CI with Java installed (`firebase emulators:exec`).
- The emulator has no App Check and no real MFA; `enforceAppCheck` and `REQUIRE_STAFF_MFA` are automatically off under `FUNCTIONS_EMULATOR=true`.
