# apps/customer-web - Customer booking PWA

**Owner:** Frontend Engineer. **Status:** Week 2 scope implemented (search, seat hold, booking, lookup). Payments, tickets and tracking arrive in later weeks.

Next.js (App Router) + TypeScript + Tailwind + TanStack Query + React Hook Form/Zod, installable PWA. Mobile-first, low bandwidth. Uses `@bus-it/ui`, `@bus-it/api-client`, `@bus-it/shared`.

## Week 2 scope

- **PWA**: `public/manifest.webmanifest` with icons derived from the official logo (`public/brand/*`, copied from `docs/brand/bus-it-logo.png`; the original is never modified), theme colour from `BRAND`, and an offline app shell (`public/sw.js` + `/offline`). The service worker caches only the shell and static assets; callables and Firestore data are never cached.
- **Home** (`/`): from city, to city, date and passengers.
- **Results** (`/search`): `trips-searchTrips` with filters for operator, depart after/before, max price and sort (departure, price, duration).
- **Trip** (`/trips/[tripId]`): live seat map (`onSnapshot`), `inventory-holdSeats` with a 10-minute countdown (cap 15 minutes), passenger details for up to 6 seats, review and `bookings-createBooking`, plus release-hold.
- **Phone OTP sign-in** (`/sign-in`): Firebase phone auth (guest checkout). The verified phone is what `bookings-createBooking` compares with the contact phone.
- **My booking** (`/bookings`): `bookings-lookupBooking` by reference plus the booking document, with a printable receipt.

Money is entered and displayed in Kwacha, sent as integer ngwee; times are shown in Africa/Lusaka.

## Known gap

`SEAT_HOLD_MAX_TOTAL_MINUTES` (15) allows one 5-minute extension, but no Week 2 callable extends a hold (`payments-initiatePayment` does it in Week 3). The UI therefore shows the 10-minute hold and the 15-minute cap as information and does not offer an "extend" action.

## Run

```
npm install            # repo root, once
cp apps/customer-web/.env.example apps/customer-web/.env.local   # then fill NEXT_PUBLIC_FIREBASE_*
npm run dev -w @bus-it/customer-web       # http://localhost:3002
npm run build -w @bus-it/customer-web
npm run test:e2e -w @bus-it/customer-web  # Playwright smoke tests (no emulators needed)
```

The service worker registers only in a production build (`next build && next start`).

Emulators need Java 11+ (not installed here): see `apps/platform-admin/README.md`. Hosting target `customer-web`.
