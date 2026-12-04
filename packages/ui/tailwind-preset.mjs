/**
 * Bus-It Tailwind preset. Brand colours come from @bus-it/shared (BRAND); never hard-code
 * brand hex values elsewhere. The brand hex values are ESTIMATES (BRAND_COLOURS_ARE_OFFICIAL=false).
 *
 * Contrast notes (WCAG AA, verified in test/contrast.test.ts):
 *  - navy on white and white on navy pass.
 *  - the raw brand green fails as a text/button background with white text (about 3.5:1), so the
 *    accent used on light surfaces is a darkened shade (`leaf-700`); the raw green is reserved for
 *    large graphics and for text on dark (navy/black) surfaces.
 *  - navy text on black fails: never use it; use white or `leaf` on dark surfaces.
 */
import { BRAND } from '@bus-it/shared';

const toRgb = (hex) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const toHex = (rgb) =>
  '#' +
  rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();

/** Linear mix: t=0 -> a, t=1 -> b. */
export const mix = (a, b, t) => {
  const ra = toRgb(a);
  const rb = toRgb(b);
  return toHex(ra.map((v, i) => v + (rb[i] - v) * t));
};

const { navy, green, white, black } = BRAND.colours;

export const navyScale = {
  50: mix(navy, white, 0.95),
  100: mix(navy, white, 0.9),
  200: mix(navy, white, 0.78),
  300: mix(navy, white, 0.6),
  400: mix(navy, white, 0.42),
  500: mix(navy, white, 0.25),
  600: mix(navy, white, 0.12),
  700: navy,
  800: mix(navy, black, 0.3),
  900: mix(navy, black, 0.55),
  DEFAULT: navy,
};

export const leafScale = {
  50: mix(green, white, 0.92),
  100: mix(green, white, 0.84),
  200: mix(green, white, 0.68),
  300: mix(green, white, 0.5),
  400: mix(green, white, 0.25),
  500: green,
  600: mix(green, black, 0.1),
  700: mix(green, black, 0.25),
  800: mix(green, black, 0.4),
  900: mix(green, black, 0.55),
  DEFAULT: mix(green, black, 0.25),
};

export const semantic = {
  primary: { DEFAULT: navy, foreground: white },
  accent: { DEFAULT: leafScale[700], foreground: white },
  /** Raw brand green, for dark surfaces and large graphics only. */
  'accent-bright': green,
  background: white,
  foreground: navyScale[900],
  muted: { DEFAULT: navyScale[50], foreground: mix(navy, white, 0.2) },
  border: navyScale[200],
  input: navyScale[300],
  ring: leafScale[500],
  /** Dark brand surface matching the logo artwork. */
  brandDark: black,
};

/** @type {import('tailwindcss').Config} */
const preset = {
  theme: {
    extend: {
      colors: { navy: navyScale, leaf: leafScale, ...semantic },
      fontFamily: {
        sans: [
          'ui-sans-serif',
          'system-ui',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      borderRadius: { lg: '0.625rem', md: '0.5rem', sm: '0.375rem' },
    },
  },
};

export default preset;
