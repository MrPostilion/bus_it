# apps/agent-web - Ticket counter and parcel agent portal

**Owner:** Frontend Engineer. **Status:** Week 2 scope implemented (counter sales, shifts, booking lookup). Parcels arrive in Week 5.

Next.js (App Router) + TypeScript + Tailwind + TanStack Query + React Hook Form/Zod, using `@bus-it/ui`, `@bus-it/api-client` and `@bus-it/shared`.

Users: `TICKET_AGENT`, `PARCEL_AGENT`, `OPERATOR_ADMIN`, `OPERATOR_MANAGER` (email + password; TOTP MFA for the admin/manager roles). The tenant always comes from the signed-in user's claims; the UI never sends `targetOperatorId`.

## Week 2 scope

- **Sign-in** with TOTP challenge when the account has a second factor; operator-role guard.
- **Sell tickets** (`/`): trip search (`trips-searchTrips`) by from city, to city, date and passengers.
- **Counter sale** (`/trips/[tripId]`): live seat map (`trips/{tripId}/seats` via `onSnapshot`), up to 6 passengers, contact details, cash tendered in Kwacha, `bookings-createCounterBooking`, then a printable receipt.
- **Hard shift guard**: the sale button is disabled and the page explains why until the agent has an open cashier shift (`cashierShifts` where `agentUid == uid` and status `OPEN`). The server also rejects with `SHIFT_NOT_OPEN`.
- **Booking lookup** (`/bookings`): `bookings-lookupBooking` by reference, then the booking document for the printable receipt.
- **My shift** (`/shift`): open a shift (station + opening float in Kwacha), see live totals, close with declared cash and variance.

Money is entered in Kwacha and sent as integer ngwee; times are shown in Africa/Lusaka.

## Run

```
npm install            # repo root, once
cp apps/agent-web/.env.example apps/agent-web/.env.local   # then fill NEXT_PUBLIC_FIREBASE_*
npm run dev -w @bus-it/agent-web          # http://localhost:3001
npm run build -w @bus-it/agent-web
npm run test:e2e -w @bus-it/agent-web     # Playwright smoke tests (no emulators needed)
```

Emulators need Java 11+ (not installed here): see `apps/platform-admin/README.md`. Hosting target `agent-web`.
