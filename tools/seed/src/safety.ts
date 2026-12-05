/**
 * Fail-closed guard. The seeder may only run against local emulators and a demo project id.
 * Any doubt throws; there is no override flag.
 */
export class SeedSafetyError extends Error {
  constructor(message: string) {
    super(`REFUSING TO SEED: ${message}`);
    this.name = 'SeedSafetyError';
  }
}

export const DEFAULT_PROJECT_ID = 'demo-bus-it';
const DEMO_PROJECT_REGEX = /^demo-[a-z0-9][a-z0-9-]*$/;
/** The only non-`demo-` id accepted: the repo's dev project id, and only together with emulator hosts. */
const EXTRA_ALLOWED_PROJECTS = ['bus-it-dev'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface EmulatorTarget {
  projectId: string;
  firestoreHost: string;
  authHost: string | null;
}

function parseHost(name: string, value: string | undefined, required: boolean): string | null {
  if (!value || value.trim() === '') {
    if (required) throw new SeedSafetyError(`${name} is not set (emulator required).`);
    return null;
  }
  const v = value.trim();
  const idx = v.lastIndexOf(':');
  const host = idx > 0 && !v.endsWith(']') ? v.slice(0, idx) : v;
  const port = idx > 0 && !v.endsWith(']') ? v.slice(idx + 1) : '';
  if (!LOCAL_HOSTS.has(host.toLowerCase())) {
    throw new SeedSafetyError(
      `${name}="${v}" is not a local address (localhost/127.0.0.1/[::1] only).`,
    );
  }
  if (!/^\d{2,5}$/.test(port)) throw new SeedSafetyError(`${name}="${v}" must be host:port.`);
  return v;
}

export function isAllowedProjectId(id: string): boolean {
  return DEMO_PROJECT_REGEX.test(id) || EXTRA_ALLOWED_PROJECTS.includes(id);
}

/**
 * @param projectArg value of `--project`, if any
 * @param opts.requireAuth true when Auth emulator users will be written (default)
 */
export function assertEmulatorOnly(
  env: Readonly<Record<string, string | undefined>>,
  projectArg?: string,
  opts: { requireAuth?: boolean } = {},
): EmulatorTarget {
  const requireAuth = opts.requireAuth ?? true;

  if (env.NODE_ENV === 'production') throw new SeedSafetyError('NODE_ENV=production.');
  if (env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new SeedSafetyError(
      'GOOGLE_APPLICATION_CREDENTIALS is set. Unset it: the seeder must never hold real credentials.',
    );
  }

  const firestoreHost = parseHost(
    'FIRESTORE_EMULATOR_HOST',
    env.FIRESTORE_EMULATOR_HOST,
    true,
  ) as string;
  const authHost = parseHost(
    'FIREBASE_AUTH_EMULATOR_HOST',
    env.FIREBASE_AUTH_EMULATOR_HOST,
    requireAuth,
  );

  const candidates = [projectArg, env.GCLOUD_PROJECT, env.GOOGLE_CLOUD_PROJECT].filter(
    (x): x is string => typeof x === 'string' && x !== '',
  );
  const projectId = candidates[0] ?? DEFAULT_PROJECT_ID;
  for (const c of candidates) {
    if (c !== projectId) {
      throw new SeedSafetyError(`conflicting project ids (${candidates.join(' vs ')}).`);
    }
  }
  if (!isAllowedProjectId(projectId)) {
    throw new SeedSafetyError(`project id "${projectId}" is not a demo id (demo-* or bus-it-dev).`);
  }
  return { projectId, firestoreHost, authHost };
}

// ---------------------------------------------------------------------------------------------
// Live dev target (the real Firebase project, via Application Default Credentials)
// ---------------------------------------------------------------------------------------------

/** The ONLY live project the seeder may write to. Hard-coded; there is no override flag. */
export const LIVE_ALLOWED_PROJECTS: readonly string[] = ['busit-zm-dev'];
/** Always refused, even if the allow-list is edited to contain such an id. */
export const PRODUCTION_ID_REGEX = /(^|[-_])prod(uction)?($|[-_])/i;

export interface LiveTarget {
  projectId: string;
}

/**
 * Guard for `--live`. Fail closed: any doubt throws. Credentials are never inspected or logged
 * (Application Default Credentials are resolved by the Admin SDK).
 *
 * @param opts.allowList test seam only; the CLI always uses {@link LIVE_ALLOWED_PROJECTS}.
 *   The production-id check still applies to whatever list is passed.
 */
export function assertLiveDevTarget(
  env: Readonly<Record<string, string | undefined>>,
  opts: { project?: string; confirm?: string; allowList?: readonly string[] },
): LiveTarget {
  const allowList = opts.allowList ?? LIVE_ALLOWED_PROJECTS;
  const project = opts.project;

  if (env.NODE_ENV === 'production') throw new SeedSafetyError('NODE_ENV=production.');
  for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'] as const) {
    if (env[name] && env[name]!.trim() !== '') {
      throw new SeedSafetyError(
        `${name} is set together with --live: the target would be ambiguous. Unset it.`,
      );
    }
  }
  if (!project) throw new SeedSafetyError('--live requires --project <id>.');
  if (PRODUCTION_ID_REGEX.test(project)) {
    throw new SeedSafetyError(`project id "${project}" looks like production.`);
  }
  if (!allowList.includes(project)) {
    throw new SeedSafetyError(
      `project id "${project}" is not on the live allow-list (${LIVE_ALLOWED_PROJECTS.join(', ')}).`,
    );
  }
  if (opts.confirm !== project) {
    throw new SeedSafetyError(`--confirm must equal the project id ("${project}").`);
  }
  for (const name of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'] as const) {
    const v = env[name];
    if (v && v !== project) {
      throw new SeedSafetyError(`${name}="${v}" conflicts with --project "${project}".`);
    }
  }
  return { projectId: project };
}
