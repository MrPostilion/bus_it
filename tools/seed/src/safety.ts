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
