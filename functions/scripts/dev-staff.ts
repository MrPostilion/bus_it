/**
 * DEV ONLY: creates test staff logins (one OPERATOR_ADMIN and one TICKET_AGENT per seeded
 * operator) on busit-zm-dev through the real operators.inviteEmployee service, so claims,
 * users/operatorEmployees docs and audit entries are written exactly as the callable would.
 *
 * Not an endpoint and never bundled into functions/dist. Run with Application Default Credentials:
 *
 *   node scripts/dev-staff.mjs --project busit-zm-dev --confirm busit-zm-dev [--out <file>]
 *
 * (scripts/dev-staff.mjs bundles and runs this file.) Emails use the reserved `.test` domain, so
 * nothing is ever delivered; a random password is set on each newly created account and written
 * only to the --out file (default: ~/busit-dev-staff-credentials.txt, outside the repo). Existing accounts are skipped and their passwords left unchanged.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  inviteEmployeeInput,
  resolvePermissions,
  Role,
  type InviteEmployeeInput,
} from '@bus-it/shared';
import { NON_PRODUCTION_PROJECTS, PRODUCTION_PROJECT_PATTERN } from '../src/lib/config.js';
import { adminAuth, db } from '../src/lib/firebase.js';
import { createLogger } from '../src/lib/logger.js';
import { defaultDeps, type ServiceCtx } from '../src/lib/service-kit.js';
import { inviteEmployee } from '../src/modules/operators/employees.js';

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
  const outFile = arg('out') ?? join(homedir(), 'busit-dev-staff-credentials.txt');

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
    `Bus-It DEV test staff on ${project} (created ${new Date().toISOString()})`,
    'Emails are not real (.test); nothing is delivered. Do not reuse these passwords anywhere.',
    '',
  ];
  const deps = defaultDeps();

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
  writeFileSync(outFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  out(`credentials written to ${outFile}`);
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
