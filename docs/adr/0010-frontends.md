# ADR 0010: Frontend monorepo and Flutter crew app

**Status:** Accepted

## Decision

- npm workspaces monorepo: `packages/*`, `functions`, `apps/*` (the Flutter app has no package.json so npm ignores it).
- Web apps (Next.js App Router, TypeScript, Tailwind, shadcn/ui, TanStack Query, React Hook Form + Zod, MapLibre): `apps/customer-web` (installable PWA), `apps/operator-web`, `apps/agent-web`, `apps/platform-admin`. Each imports `@bus-it/shared` for schemas, enums and the callable registry, and uses the Firebase Web SDK (Auth, Firestore reads, Functions, App Check with reCAPTCHA Enterprise).
- Hosting: Firebase Hosting web-frameworks targets are configured in `firebase.json` as placeholders; DevOps may switch to Firebase App Hosting (recommended for Next.js SSR) — record that as a new ADR.
- `apps/crew-mobile`: Flutter (Riverpod, firebase_auth, cloud_firestore, cloud_functions, mobile_scanner, geolocator with background location, sqflite). App Check via Play Integrity. Android first.
- Map tiles from a licensed provider (MapTiler/Stadia or similar), never public OSM tiles in production.

## Consequences

- The Dart app cannot import `@bus-it/shared`; enums, error codes and the QR format are mirrored by hand and covered by contract tests.
