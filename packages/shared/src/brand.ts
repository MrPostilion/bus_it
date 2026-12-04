/**
 * Brand tokens (product owner, 2026-12-04). Source artwork: docs/brand/bus-it-logo.png
 * (navy/white coach, green swoosh, wordmark "busit": "bus" navy, "it" green, on black).
 *
 * ESTIMATED: the hex values below were sampled by eye from the raster logo. Replace them
 * when the official brand values are supplied, and set BRAND_COLOURS_ARE_OFFICIAL = true.
 *
 * The application name stays configurable (brief section 1; docs/adr/0018): apps read it from
 * config/platformSettings.appName or NEXT_PUBLIC_APP_NAME and fall back to BRAND.name.
 */
export const BRAND_COLOURS_ARE_OFFICIAL = false;

export const BRAND = {
  name: 'Bus-It',
  /** Wordmark as drawn in the logo. */
  wordmark: 'busit',
  logoAssetPath: 'docs/brand/bus-it-logo.png',
  colours: {
    /** Primary: coach body and "bus" wordmark. Estimated. */
    navy: '#0A1F4D',
    /** Accent: swoosh and "it" wordmark. Estimated. */
    green: '#1E9E1E',
    white: '#FFFFFF',
    /** Logo background. */
    black: '#000000',
  },
} as const;

export type BrandColour = keyof typeof BRAND.colours;

/** Semantic tokens for UIs (Tailwind theme, Flutter ThemeData, PDF tickets, labels). */
export const BRAND_THEME = {
  primary: BRAND.colours.navy,
  onPrimary: BRAND.colours.white,
  accent: BRAND.colours.green,
  onAccent: BRAND.colours.white,
  /** Splash / dark hero background matching the logo artwork. */
  brandDarkBackground: BRAND.colours.black,
} as const;
