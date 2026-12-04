/**
 * Bus-It demo-data seeder.
 *
 *   --dry-run      validate and print counts; needs no emulator
 *   --project ID   project id (demo-* or bus-it-dev); default demo-bus-it
 *   --no-auth      skip Auth emulator users (Firestore only)
 *   --json         machine-readable summary
 */
import { buildPlan, countByKind, GENERATORS } from './plan.js';
import { assertEmulatorOnly } from './safety.js';
import { validatePlan } from './validate.js';

interface Args {
  dryRun: boolean;
  project?: string;
  noAuth: boolean;
  json: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { dryRun: false, noAuth: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--dry-run') a.dryRun = true;
    else if (v === '--no-auth') a.noAuth = true;
    else if (v === '--json') a.json = true;
    else if (v === '--project') a.project = argv[++i];
    else throw new Error(`Unknown argument: ${v}`);
  }
  return a;
}

const out = (s: string): void => void process.stdout.write(`${s}\n`);
const errOut = (s: string): void => void process.stderr.write(`${s}\n`);

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseArgs(argv);

  // The guard runs even for dry runs only when an emulator is configured; a dry run never writes.
  let target = null as ReturnType<typeof assertEmulatorOnly> | null;
  if (!args.dryRun) target = assertEmulatorOnly(env, args.project, { requireAuth: !args.noAuth });

  const plan = buildPlan();
  const report = validatePlan(plan);
  const counts = countByKind(plan);
  const summary = {
    mode: args.dryRun ? 'dry-run' : 'write',
    project: target?.projectId ?? null,
    documents: plan.docs.size,
    authUsers: plan.authUsers.length,
    byCollection: counts,
    generators: GENERATORS.map((g) => ({ name: g.name, week: g.week, implemented: g.implemented })),
    valid: report.ok,
    errors: report.errors,
  };

  if (args.json) out(JSON.stringify(summary, null, 2));
  else {
    out(`Bus-It seed (${summary.mode})`);
    for (const [k, n] of Object.entries(counts)) out(`  ${k.padEnd(20)} ${n}`);
    out(`  ${'auth users'.padEnd(20)} ${plan.authUsers.length}`);
    out(`  ${'TOTAL documents'.padEnd(20)} ${plan.docs.size}`);
    for (const g of GENERATORS)
      if (!g.implemented) out(`  generator "${g.name}" (week ${g.week}): TODO stub, skipped`);
    out(report.ok ? 'Validation: OK' : `Validation: ${report.errors.length} error(s)`);
    for (const e of report.errors.slice(0, 50)) errOut(`  - ${e}`);
  }
  if (!report.ok) return 1;
  if (args.dryRun || !target) return 0;

  const { writePlan } = await import('./writer.js');
  const res = await writePlan(plan, target, { auth: !args.noAuth });
  out(`Wrote ${res.docs} documents to ${target.firestoreHost} (project ${target.projectId}).`);
  if (!args.noAuth)
    out(
      `Auth emulator users: ${res.authCreated} created, ${res.authUpdated} updated. Password for email users: see support.ts DEMO_PASSWORD.`,
    );
  return 0;
}
