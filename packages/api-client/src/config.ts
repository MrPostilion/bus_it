import { BRAND } from '@bus-it/shared';

/**
 * Environment-driven configuration. Next.js inlines `process.env.NEXT_PUBLIC_*` only when the
 * full literal name is written, so every variable is referenced explicitly here.
 * No secrets live here: Firebase web config values are public identifiers.
 */
export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

/** Demo project id used for the emulator suite when none is configured. */
export const DEFAULT_PROJECT_ID = 'bus-it-dev';

export const USE_EMULATORS = process.env.NEXT_PUBLIC_USE_EMULATORS === 'true';
export const EMULATOR_HOST = process.env.NEXT_PUBLIC_EMULATOR_HOST || '127.0.0.1';
/** Firestore emulator port. 8080 is often taken by other local servers, so the suite uses 8085. */
export const FIRESTORE_EMULATOR_PORT = Number(
  process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT || 8085,
);
export const FUNCTIONS_REGION = process.env.NEXT_PUBLIC_FUNCTIONS_REGION || 'africa-south1';

/** Configurable application name (ADR 0018); defaults to the brand name. */
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || BRAND.name;

/**
 * Whether the UI forces TOTP MFA for staff roles. Mirrors the server param REQUIRE_STAFF_MFA
 * (false only in the emulator). Defaults to true; the server remains the enforcement point.
 */
export const REQUIRE_STAFF_MFA = process.env.NEXT_PUBLIC_REQUIRE_STAFF_MFA !== 'false';

export const RECAPTCHA_ENTERPRISE_SITE_KEY =
  process.env.NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY || '';
export const APPCHECK_DEBUG = process.env.NEXT_PUBLIC_APPCHECK_DEBUG === 'true';

export function readFirebaseConfig(): FirebaseWebConfig {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID;
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || (USE_EMULATORS ? 'demo-api-key' : ''),
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || (USE_EMULATORS ? 'demo-app-id' : ''),
  };
}

export function assertFirebaseConfig(cfg: FirebaseWebConfig): void {
  const missing = (['apiKey', 'appId'] as const).filter((k) => !cfg[k]);
  if (missing.length > 0) {
    throw new Error(
      `Missing Firebase web config (${missing.join(', ')}). Copy .env.example to .env.local and set NEXT_PUBLIC_FIREBASE_*.`,
    );
  }
}
