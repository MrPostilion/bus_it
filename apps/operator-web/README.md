# apps/operator-web - Bus operator portal

Next.js (App Router) + TypeScript + Tailwind + TanStack Query + React Hook Form/Zod. Uses `@bus-it/ui`, `@bus-it/api-client`, `@bus-it/shared`.

Users: `OPERATOR_ADMIN`, `OPERATOR_MANAGER` (email + password + TOTP MFA). The tenant always comes from the signed-in user's claims; the UI never sends `targetOperatorId`.

## Week 1 scope

- Sign-in with TOTP challenge and enrolment; guard by operator roles; banner when the operator is not ACTIVE.
- Operator profile (view/edit). Logo upload is intentionally absent: Storage rules and an upload flow are not in the Week 1 backend.
- Employees: invite, change role, deactivate/reactivate (admins only; managers read-only).
- Stations (own stations + shared termini), Fleet (buses: list, create, edit, status), Seat layouts with a visual editor (2x2, 2x3, custom grids; seats, aisle, driver, doors, emergency exits, toilet/stairs; live capacity; validated by the shared schema), Routes (ordered stops with timings and distances, station picker, fares typed in Kwacha and stored as ngwee, activate/deactivate).

## Week 2 scope

- **Trips** (`/trips`): list filtered by service date, route and status; create one trip (route, bus, driver, conductor, departure date/time in Africa/Lusaka, per-trip fare overrides, publish toggle); bulk create up to 31 dates at one local departure time with created/conflict reporting; trip detail with schedule edit, resource assignment, publish and cancel-with-reason.
- **Seat blocking** (`/trips/[id]/seats`): live seat map (`onSnapshot`), block/unblock selected seats with a reason (max 100 characters), list of currently blocked seats.
- **Cashier shifts** (`/shifts`): shift list with opening float, cash and mobile-money sales, tickets sold, declared cash and variance; open shift (station + float in Kwacha), close shift (declared cash with expected/variance preview) and reconcile.

Opening and closing a till needs `cashier:shift.operate`, which operator admins and managers do not hold (agents do). The page therefore shows open/close only when the signed-in user has that permission and always shows reconcile for `cashier:shift.reconcile`.

All money is entered in Kwacha and sent as integer ngwee (`packages/shared/src/money.ts`); all times are displayed in Africa/Lusaka (`formatLusaka`) and sent as ISO-8601 with the `+02:00` offset.

## Run

```
npm install            # repo root, once
cp apps/operator-web/.env.example apps/operator-web/.env.local   # then fill NEXT_PUBLIC_FIREBASE_*
npm run dev -w @bus-it/operator-web       # http://localhost:3000
npm run build -w @bus-it/operator-web
npm test -w @bus-it/operator-web          # seat-layout, route-form and Lusaka time unit tests
npm run test:e2e -w @bus-it/operator-web  # Playwright smoke tests (no emulators needed)
```

Port 3000: `agent-web` owns 3001 and `customer-web` 3002 (Week 2 port allocation).

Emulators need Java 11+ (not installed here): see `apps/platform-admin/README.md`. Hosting target `operator-web`.
