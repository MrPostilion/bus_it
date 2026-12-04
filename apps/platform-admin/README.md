# apps/platform-admin - Bus-It platform administration

Next.js (App Router) + TypeScript + Tailwind + TanStack Query. Uses `@bus-it/ui` (design system), `@bus-it/api-client` (Firebase init, typed callables, hooks, auth) and `@bus-it/shared`.

Users: `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` (email + password + TOTP MFA, enrolment forced at first sign-in).

## Week 1 scope

- Sign-in with TOTP challenge and enrolment (`/sign-in`, `/mfa/enrol`); route guard by role and MFA state.
- Dashboard (counts), Operators (list, status filter, register/onboard, detail, approve / activate / suspend with confirm dialogs, read-only employee list), Cities, Stations (shared termini and operator stations), Audit log viewer (Firestore read, newest first).
- Mutations only through Week 1 callables; lists are direct Firestore reads (there are no Week 1 list callables). Support role sees read-only views (buttons follow `auth-getMyProfile` permissions).

## Run

```
npm install            # repo root, once
cp apps/platform-admin/.env.example apps/platform-admin/.env.local   # then fill NEXT_PUBLIC_FIREBASE_*
npm run dev -w @bus-it/platform-admin     # http://localhost:3003
npm run build -w @bus-it/platform-admin
npm run test:e2e -w @bus-it/platform-admin   # Playwright smoke test (no emulators needed)
```

Emulators (need Java 11+, not installed here): set `NEXT_PUBLIC_USE_EMULATORS=true` and `NEXT_PUBLIC_REQUIRE_STAFF_MFA=false`, then `npm run emulators`.

Branding: logo copied to `public/brand/` (original untouched); icons generated with `packages/ui/scripts/generate-brand-icons.ps1`. A vector (SVG) logo is still needed for crisp favicons and print. Hosting target `platform-admin`.
