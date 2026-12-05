import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import {
  APPCHECK_DEBUG,
  EMULATOR_HOST,
  FIRESTORE_EMULATOR_PORT,
  FUNCTIONS_REGION,
  RECAPTCHA_ENTERPRISE_SITE_KEY,
  USE_EMULATORS,
  assertFirebaseConfig,
  readFirebaseConfig,
} from './config';

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

export type AppCheckStatus = 'disabled' | 'ready' | 'error';

let services: FirebaseServices | null = null;
let appCheckStatus: AppCheckStatus = 'disabled';

function initAppCheck(app: FirebaseApp): void {
  // Emulators do not enforce App Check; skip when no site key is configured.
  if (USE_EMULATORS || !RECAPTCHA_ENTERPRISE_SITE_KEY || typeof window === 'undefined') return;
  // Loaded lazily so server rendering and emulator runs never touch reCAPTCHA.
  void import('firebase/app-check')
    .then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) => {
      if (APPCHECK_DEBUG) {
        (
          self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }
        ).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      }
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
        isTokenAutoRefreshEnabled: true,
      });
      appCheckStatus = 'ready';
    })
    .catch(() => {
      appCheckStatus = 'error';
    });
}

/**
 * Lazily initialises Firebase once per page. Call from effects or event handlers, not during
 * server rendering. Connects to the emulator suite when NEXT_PUBLIC_USE_EMULATORS=true.
 */
export function getFirebase(): FirebaseServices {
  if (services) return services;
  const cfg = readFirebaseConfig();
  assertFirebaseConfig(cfg);
  const fresh = getApps().length === 0;
  const app = fresh ? initializeApp(cfg) : getApp();
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, FUNCTIONS_REGION);
  if (fresh) {
    if (USE_EMULATORS) {
      connectAuthEmulator(auth, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);
      connectFunctionsEmulator(functions, EMULATOR_HOST, 5001);
    } else {
      initAppCheck(app);
    }
  }
  services = { app, auth, db, functions };
  return services;
}

/** App Check hook: initialises Firebase (and App Check when configured) and reports status. */
export function getAppCheckStatus(): AppCheckStatus {
  return appCheckStatus;
}
