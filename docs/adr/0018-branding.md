# ADR 0018: Branding and configurable application name

**Status:** Accepted (product owner, 2026-12-04)

## Decision

- The brand is **Bus-It**. Official logo: `docs/brand/bus-it-logo.png` (navy/white coach with green swoosh, wordmark "busit" with "bus" navy and "it" green, on black). The PNG is never edited in this repo; derived assets (favicons, PWA icons, Android launcher icons, print logos) are generated into each app.
- Brand tokens live in `packages/shared/src/brand.ts`: name `Bus-It`, navy `#0A1F4D`, green `#1E9E1E`, white, black. **The hex values are estimates** (`BRAND_COLOURS_ARE_OFFICIAL = false`) until the product owner supplies official values.
- Every app uses the logo and palette in headers, favicons/PWA icons, printed tickets, parcel labels and the Flutter app (launcher icon, splash, theme).
- The application name stays configurable (brief §1): apps read `config/platformSettings.appName` (runtime) or `NEXT_PUBLIC_APP_NAME` (build) and default to `BRAND.name` = "Bus-It". Code never hard-codes the name in logic.

## Consequences

- The supplied logo is a raster on black with a glow effect; small sizes (16–32 px favicons) and print on white need a vector/flat version (open question for the product owner).
- Navy text on black is low contrast; on dark backgrounds use the white/green variants; check WCAG AA contrast for all text uses of the palette.
