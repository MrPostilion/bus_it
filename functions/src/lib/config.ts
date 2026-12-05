/**
 * Runtime configuration and environment guards.
 *
 * Region (docs/adr/0002): callables, HTTP and Firestore triggers run in africa-south1
 * (Johannesburg; 2nd gen only), co-located with Firestore. Cloud Scheduler is NOT available
 * in africa-south1, so scheduled functions run in SCHEDULER_REGION and reach Firestore
 * cross-region.
 *
 * Environment guard (docs/adr/0021): FAIL CLOSED. Production is assumed unless the runtime is
 * positively identified as non-production:
 *   1. A project id matching PRODUCTION_PROJECT_PATTERN (e.g. `busit-zm-prod`) is production,
 *      whatever BUSIT_ENV or FUNCTIONS_EMULATOR say.
 *   2. BUSIT_ENV=production (or any unknown value) is production.
 *   3. FUNCTIONS_EMULATOR=true means `local` only for an empty project id (unit tests), a
 *      `demo-*` project, or an allow-listed non-production project. The flag alone never makes a
 *      deployed project non-production.
 *   4. Otherwise only the allow-listed project ids in NON_PRODUCTION_PROJECTS are non-production.
 *      Everything else, including a missing BUSIT_ENV on an unknown project, is production.
 */
import { defineBoolean, defineString } from 'firebase-functions/params';
import { APP_ENVIRONMENT_VALUES, AppErrorCode, type AppEnvironment } from '@bus-it/shared';
import { AppError } from './errors.js';

export const REGION = 'africa-south1';
export const SCHEDULER_REGION = 'europe-west1';

/**
 * One of local | dev | staging | production. Set per project in functions/.env.<projectId>.
 * The default is `production` so a forgotten value fails closed. The guard reads the raw
 * environment variable (see `resolveEnvironment`) so an explicit value can be told apart from
 * the default.
 */
export const BUSIT_ENV = defineString('BUSIT_ENV', {
  default: 'production',
  description: 'Deployment environment: local | dev | staging | production',
});

/** Require a TOTP second factor for privileged staff roles. Only ever false in the emulator. */
export const REQUIRE_STAFF_MFA = defineBoolean('REQUIRE_STAFF_MFA', { default: true });

/**
 * Project ids that are production regardless of BUSIT_ENV or the emulator flag. Matches a
 * `prod` / `production` segment delimited by `-`/`_` or the string ends, so `busit-zm-prod`,
 * `bus-it-prod`, `busit-prod-zm` and `busit_production` all match, while `busit-zm-dev`,
 * `products-demo` and `reprodx` do not.
 */
export const PRODUCTION_PROJECT_PATTERN = /(?:^|[-_])prod(?:uction)?(?:$|[-_])/i;

/**
 * The ONLY deployed projects that may run non-production code paths (mock providers, dev-only
 * callables). Adding a project here is a reviewed code change, never an env var.
 */
export const NON_PRODUCTION_PROJECTS: Readonly<Record<string, 'dev' | 'staging'>> = {
  'busit-zm-dev': 'dev',
  // Legacy dev project id (pre-2026-12 rename).
  'bus-it-dev': 'dev',
};

export interface EnvironmentFacts {
  /** process.env.FUNCTIONS_EMULATOR === 'true' */
  emulatorFlag: boolean;
  /** GCLOUD_PROJECT / GOOGLE_CLOUD_PROJECT, '' when absent. */
  projectId: string;
  /** Raw BUSIT_ENV, undefined when unset. */
  busitEnv: string | undefined;
}

/** Pure resolution of the environment from runtime facts (unit-tested). Fails closed. */
export function resolveEnvironment(facts: EnvironmentFacts): AppEnvironment {
  const project = facts.projectId.trim().toLowerCase();
  if (PRODUCTION_PROJECT_PATTERN.test(project)) return 'production';

  const raw = facts.busitEnv?.trim().toLowerCase();
  const declared: AppEnvironment | undefined =
    raw === undefined || raw === ''
      ? undefined
      : (APP_ENVIRONMENT_VALUES as readonly string[]).includes(raw)
        ? (raw as AppEnvironment)
        : 'production'; // unknown values fail closed
  if (declared === 'production') return 'production';

  const allowListed = Object.prototype.hasOwnProperty.call(NON_PRODUCTION_PROJECTS, project)
    ? NON_PRODUCTION_PROJECTS[project]
    : undefined;

  if (facts.emulatorFlag && (project === '' || project.startsWith('demo-') || allowListed)) {
    return 'local';
  }
  if (allowListed) {
    return declared === 'staging' ? 'staging' : allowListed;
  }
  return 'production';
}

const facts = (): EnvironmentFacts => ({
  emulatorFlag: process.env.FUNCTIONS_EMULATOR === 'true',
  projectId: process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '',
  busitEnv: process.env.BUSIT_ENV,
});

export function currentEnvironment(): AppEnvironment {
  return resolveEnvironment(facts());
}

/**
 * True only inside a positively identified emulator / unit-test process. The emulator flag on
 * a deployed non-allow-listed or production project does NOT count.
 */
export const isEmulator = (): boolean => currentEnvironment() === 'local';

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
