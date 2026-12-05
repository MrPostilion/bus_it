/**
 * DEV ONLY: creates test staff logins on busit-zm-dev through the real
 * operators.inviteEmployee service, so claims, users/operatorEmployees docs and audit entries are
 * written exactly as the callable would.
 *   default: one OPERATOR_ADMIN and one TICKET_AGENT per active operator (email + password).
 *   --crew:  one DRIVER and one CONDUCTOR per operator (phone OTP). Their numbers are registered
 *            as Firebase Auth *test phone numbers* with a fixed code, so no SMS is ever sent.
 *            Firebase allows at most 10 test numbers per project.
 *   --assign-crew: assigns each operator's active DRIVER and CONDUCTOR to its SCHEDULED trips
 *            that have no crew, in departure order, through the real trips.assignResources
 *            service (crew checks, schedule locks, CREW_ASSIGNED event, audit). Trips whose time
 *            window clashes with one already assigned are skipped and reported.
 *
 * Not an endpoint and never bundled into functions/dist. Run with Application Default Credentials:
 *
 *   node scripts/dev-staff.mjs --project busit-zm-dev --confirm busit-zm-dev [--crew] [--out <file>]
 *
 * (scripts/dev-staff.mjs bundles and runs this file.) Emails use the reserved `.test` domain, so
 * nothing is ever delivered; a random password is set on each newly created account. Passwords and
 * codes are written only to the --out file, which is appended to (default:
 * ~/busit-dev-staff-credentials.txt or ~/busit-dev-crew-credentials.txt, outside the repo).
 * Existing accounts are skipped and their passwords/codes left unchanged.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  inviteEmployeeInput,
  resolvePermissions,
  Role,
  type InviteEmployeeInput,
} from '@bus-it/shared';
import { NON_PRODUCTION_PROJECTS, PRODUCTION_PROJECT_PATTERN } from '../src/lib/config.js';
import { applicationDefault } from 'firebase-admin/app';
import { adminAuth, db } from '../src/lib/firebase.js';
import { createLogger } from '../src/lib/logger.js';
import { defaultDeps, type ServiceCtx } from '../src/lib/service-kit.js';
import { inviteEmployee } from '../src/modules/operators/employees.js';
import { assignResources } from '../src/modules/trips/service.js';
import { AppError } from '../src/lib/errors.js';

const ALLOWED = new Set(['busit-zm-dev']);
const EMAIL_DOMAIN = 'busit-dev.test';
const AGENT_STATION = 'stn-lusaka';

const out = (m: string): void => {
  process.stdout.write(`${m}\n`);
};
const fail = (m: string): never => {
  process.stderr.write(`dev-staff: ${m}\n`);
  process.exit(1);
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : undefined;
}

/** Crew test numbers: +260 97 000 01NN (valid Zambian mobile format; registered as test numbers). */
const crewPhone = (n: number): string => `+2609700001${String(n).padStart(2, '0')}`;
const MAX_TEST_NUMBERS = 10;

/** Merges Auth test phone numbers (Identity Toolkit admin API) and returns the full map. */
async function ensureTestPhoneNumbers(
  project: string,
  wanted: readonly string[],
): Promise<Record<string, string>> {
  const { access_token } = await applicationDefault().getAccessToken();
  const url = `https://identitytoolkit.googleapis.com/admin/v2/projects/${project}/config`;
  const headers = {
    Authorization: `Bearer ${access_token}`,
    'x-goog-user-project': project,
    'Content-Type': 'application/json',
  };
  const res = await fetch(url, { headers });
  if (!res.ok) fail(`reading Auth config failed: HTTP ${res.status}`);
  const cfg = (await res.json()) as {
    signIn?: { phoneNumber?: { testPhoneNumbers?: Record<string, string> } };
  };
  const current = { ...(cfg.signIn?.phoneNumber?.testPhoneNumbers ?? {}) };
  const missing = wanted.filter((n) => !(n in current));
  if (missing.length === 0) return current;
  if (Object.keys(current).length + missing.length > MAX_TEST_NUMBERS) {
    fail(`would exceed Firebase's ${MAX_TEST_NUMBERS} test phone numbers`);
  }
  for (const n of missing) current[n] = String(100000 + (randomBytes(4).readUInt32BE() % 900000));
  const patch = await fetch(`${url}?updateMask=signIn.phoneNumber.testPhoneNumbers`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ signIn: { phoneNumber: { testPhoneNumbers: current } } }),
  });
  if (!patch.ok) fail(`updating Auth test phone numbers failed: HTTP ${patch.status}`);
  out(`registered ${missing.length} Auth test phone number(s)`);
  return current;
}

/** 18 chars from an unambiguous alphabet plus required character classes. */
function password(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  let p = '';
  for (const b of bytes) p += alphabet[b % alphabet.length];
  return `${p}#7`;
}

async function main(): Promise<void> {
  const project = arg('project');
  if (!project) fail('--project is required');
  if (PRODUCTION_PROJECT_PATTERN.test(project!)) fail(`"${project}" looks like production`);
  if (!ALLOWED.has(project!) || !(project! in NON_PRODUCTION_PROJECTS)) {
    fail(`"${project}" is not on the dev allow-list`);
  }
  if (arg('confirm') !== project) fail('--confirm must equal --project');
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    fail('emulator host variables are set; unset them');
  }
  for (const v of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'] as const) {
    if (process.env[v] && process.env[v] !== project) fail(`${v} conflicts with --project`);
  }
  process.env.GCLOUD_PROJECT = project;
  process.env.BUSIT_ENV = 'dev';
  const crew = process.argv.includes('--crew');
  const outFile =
    arg('out') ??
    join(homedir(), crew ? 'busit-dev-crew-credentials.txt' : 'busit-dev-staff-credentials.txt');

  const admins = await db()
    .collection('users')
    .where('role', '==', Role.PLATFORM_SUPER_ADMIN)
    .where('status', '==', 'ACTIVE')
    .limit(1)
    .get();
  const actorUid =
    admins.docs[0]?.id ?? fail('no active PLATFORM_SUPER_ADMIN; run bootstrap first');

  const ctx: ServiceCtx = {
    actor: {
      uid: actorUid,
      role: Role.PLATFORM_SUPER_ADMIN,
      operatorId: null,
      permissions: resolvePermissions(Role.PLATFORM_SUPER_ADMIN),
      isPlatform: true,
      mfaVerified: true,
      verifiedPhone: null,
    },
    audit: {
      correlationId: `dev-staff-${randomUUID()}`,
      appCheckVerified: false,
      log: createLogger({ source: 'scripts/dev-staff' }),
    },
  };

  const operators = await db().collection('operators').where('status', '==', 'ACTIVE').get();
  if (operators.empty) fail('no active operators; run the seed first');

  const lines: string[] = [
    `Bus-It DEV test ${crew ? 'crew' : 'staff'} on ${project} (run ${new Date().toISOString()})`,
    crew
      ? 'Phone sign-in with Firebase test numbers: no SMS is sent; enter the fixed code shown.'
      : 'Emails are not real (.test); nothing is delivered. Do not reuse these passwords anywhere.',
    '',
  ];
  const deps = defaultDeps();

  if (process.argv.includes('--assign-crew')) {
    for (const op of operators.docs) {
      const crewOf = async (role: Role): Promise<string | null> => {
        const s = await db()
          .collection('operatorEmployees')
          .where('operatorId', '==', op.id)
          .where('role', '==', role)
          .where('status', '==', 'ACTIVE')
          .limit(1)
          .get();
        return s.docs[0]?.id ?? null;
      };
      const driverUid = await crewOf(Role.DRIVER);
      const conductorUid = await crewOf(Role.CONDUCTOR);
      if (!driverUid || !conductorUid) {
        out(`${op.id}: no active driver/conductor; run --crew first`);
        continue;
      }
      const trips = (await db().collection('trips').where('operatorId', '==', op.id).get()).docs
        .filter((t) => t.get('status') === 'SCHEDULED' && !t.get('driverUid'))
        .sort((a, b) => a.get('departureAt').toMillis() - b.get('departureAt').toMillis());
      let assigned = 0;
      for (const t of trips) {
        try {
          await assignResources(deps, ctx, {
            targetOperatorId: op.id,
            tripId: t.id,
            driverUid,
            conductorUid,
          });
          assigned += 1;
        } catch (e) {
          const code =
            e instanceof AppError ? e.code : `ERROR ${e instanceof Error ? e.message : String(e)}`;
          out(`${op.id}: skip ${t.id} (${t.get('serviceDate')}): ${code}`);
        }
      }
      out(`${op.id}: crew assigned to ${assigned}/${trips.length} trips`);
    }
    return;
  }

  if (crew) {
    const plan = operators.docs.flatMap((op, i) => [
      { op, role: Role.DRIVER, label: 'Driver', phone: crewPhone(i * 2 + 1) },
      { op, role: Role.CONDUCTOR, label: 'Conductor', phone: crewPhone(i * 2 + 2) },
    ]);
    const codes = await ensureTestPhoneNumbers(
      project!,
      plan.map((p) => p.phone),
    );
    for (const p of plan) {
      const name = String(p.op.get('name') ?? p.op.id).replace(/ \(Demo\) Limited$/, '');
      const existing = await adminAuth()
        .getUserByPhoneNumber(p.phone)
        .catch(() => null);
      if (existing) {
        out(`skip   ${p.phone} (already exists)`);
      } else {
        await inviteEmployee(
          deps,
          ctx,
          inviteEmployeeInput.parse({
            targetOperatorId: p.op.id,
            role: p.role,
            displayName: `${name} ${p.label} (Demo)`,
            phoneE164: p.phone,
            idempotencyKey: randomUUID(),
          }),
        );
        out(`create ${p.phone} ${p.role}`);
      }
      lines.push(
        `${p.op.id.padEnd(12)} ${p.role.padEnd(10)} ${p.phone}  code ${codes[p.phone] ?? '?'}`,
      );
    }
    appendFileSync(outFile, `${lines.join('\n')}\n\n`, { mode: 0o600 });
    out(`codes written to ${outFile}`);
    return;
  }

  for (const op of operators.docs) {
    const slug = op.id.replace(/^op-/, '');
    const name = String(op.get('name') ?? op.id).replace(/ \(Demo\) Limited$/, '');
    const people: Array<{ role: Role; label: string; email: string; station?: string }> = [
      { role: Role.OPERATOR_ADMIN, label: 'Admin', email: `admin.${slug}@${EMAIL_DOMAIN}` },
      {
        role: Role.TICKET_AGENT,
        label: 'Counter Agent',
        email: `agent.${slug}@${EMAIL_DOMAIN}`,
        station: AGENT_STATION,
      },
    ];
    for (const p of people) {
      const existing = await adminAuth()
        .getUserByEmail(p.email)
        .catch(() => null);
      if (existing) {
        out(`skip   ${p.email} (already exists)`);
        lines.push(`${op.id}  ${p.role.padEnd(15)} ${p.email}  (existing; password unchanged)`);
        continue;
      }
      const input: InviteEmployeeInput = inviteEmployeeInput.parse({
        targetOperatorId: op.id,
        role: p.role,
        displayName: `${name} ${p.label} (Demo)`,
        email: p.email,
        ...(p.station ? { homeStationId: p.station } : {}),
        idempotencyKey: randomUUID(),
      });
      const res = await inviteEmployee(deps, ctx, input);
      const pw = password();
      await adminAuth().updateUser(res.uid, { password: pw, emailVerified: true });
      out(`create ${p.email} ${p.role}`);
      lines.push(`${op.id}  ${p.role.padEnd(15)} ${p.email}  ${pw}`);
    }
  }
  appendFileSync(outFile, `${lines.join('\n')}\n\n`, { mode: 0o600 });
  out(`credentials written to ${outFile}`);
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
