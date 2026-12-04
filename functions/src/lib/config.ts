/**
 * Runtime configuration and environment guards.
 *
 * Region (docs/adr/0002): callables, HTTP and Firestore triggers run in africa-south1
 * (Johannesburg; 2nd gen only), co-located with Firestore. Cloud Scheduler is NOT available
 * in africa-south1, so scheduled functions run in SCHEDULER_REGION and reach Firestore
 * cross-region.
 */
import { defineBoolean, defineString } from 'firebase-functions/params';
import { APP_ENVIRONMENT_VALUES, AppErrorCode, type AppEnvironment } from '@bus-it/shared';
import { AppError } from './errors.js';

export const REGION = 'africa-south1';
export const SCHEDULER_REGION = 'europe-west1';

/** One of local | dev | staging | production. Set per project in functions/.env.<projectId>. */
export const BUSIT_ENV = defineString('BUSIT_ENV', {
  default: 'local',
  description: 'Deployment environment: local | dev | staging | production',
});

/** Require a TOTP second factor for privileged staff roles. Only ever false in the emulator. */
export const REQUIRE_STAFF_MFA = defineBoolean('REQUIRE_STAFF_MFA', { default: true });

export const isEmulator = (): boolean => process.env.FUNCTIONS_EMULATOR === 'true';

/** Project ids that are production regardless of BUSIT_ENV (belt and braces). */
const PRODUCTION_PROJECT_PATTERN = /-prod$/;

export function currentEnvironment(): AppEnvironment {
  if (isEmulator()) return 'local';
  const project = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '';
  if (PRODUCTION_PROJECT_PATTERN.test(project)) return 'production';
  const raw = BUSIT_ENV.value();
  // Unknown values fail closed: treat as production.
  return (APP_ENVIRONMENT_VALUES as readonly string[]).includes(raw)
    ? (raw as AppEnvironment)
    : 'production';
}

export const isProduction = (): boolean => currentEnvironment() === 'production';

/**
 * Guard for mock providers and dev-only callables. Throws MOCK_PROVIDER_FORBIDDEN in
 * production. Mocks must call this in their constructor AND on every operation.
 */
export function assertNotProduction(feature: string): void {
  if (isProduction()) {
    throw new AppError(
      AppErrorCode.MOCK_PROVIDER_FORBIDDEN,
      `${feature} is disabled in production`,
    );
  }
}

/** App Check is enforced on all deployed callables; the emulator has no App Check. */
export const enforceAppCheck = (): boolean => !isEmulator();
