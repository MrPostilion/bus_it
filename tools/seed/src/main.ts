/**
 * Bus-It demo-data seeder.
 *
 *   --dry-run          validate and print counts; needs no emulator
 *   --project ID       project id (demo-* or bus-it-dev); default demo-bus-it
 *   --no-auth          skip Auth emulator users (Firestore only)
 *   --json             machine-readable summary
 *   --base-date DATE   YYYY-MM-DD (Africa/Lusaka) that trip dates are offset from; default today
 *   --live             write to the REAL dev project (reference data + trips only; no people)
 *   --confirm ID       with --live: must equal --project (and be on the hard-coded allow-list)
 */
import { buildPlan, countByKind, GENERATORS } from './plan.js';
import { assertEmulatorOnly, assertLiveDevTarget, type LiveTarget } from './safety.js';
import { validatePlan } from './validate.js';

interface Args {
  dryRun: boolean;
  project?: string;
  noAuth: boolean;
  json: boolean;
  live: boolean;
  confirm?: string;
  baseDate?: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { dryRun: false, noAuth: false, json: false, live: false };
  const value = (i: number, name: string): string => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--dry-run') a.dryRun = true;
    else if (v === '--no-auth') a.noAuth = true;
    else if (v === '--json') a.json = true;
    else if (v === '--live') a.live = true;
    else if (v === '--project') a.project = value(++i, v);
    else if (v === '--confirm') a.confirm = value(++i, v);
    else if (v === '--base-date') a.baseDate = value(++i, v);
    else throw new Error(`Unknown argument: ${v}`);
  }
  return a;
}

const out = (s: string): void => void process.stdout.write(`${s}\n`);
const errOut = (s: string): void => void process.stderr.write(`${s}\n`);

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseArgs(argv);

  // The guards run for dry runs only when --live is given (so the lead can preview exactly
  // what a live run would write); a dry run never writes.
  let target = null as ReturnType<typeof assertEmulatorOnly> | null;
  let liveTarget: LiveTarget | null = null;
  if (args.live) {
    liveTarget = assertLiveDevTarget(env, {
      ...(args.project ? { project: args.project } : {}),
      ...(args.confirm ? { confirm: args.confirm } : {}),
    });
  } else if (!args.dryRun) {
    target = assertEmulatorOnly(env, args.project, { requireAuth: !args.noAuth });
  }

  const plan = buildPlan({
    live: args.live,
    ...(args.baseDate ? { baseDate: args.baseDate } : {}),
  });
  const report = validatePlan(plan);
  const counts = countByKind(plan);
  const projectId = liveTarget?.projectId ?? target?.projectId ?? null;
  const summary = {
    mode: `${args.live ? 'live ' : ''}${args.dryRun ? 'dry-run' : 'write'}`,
    project: projectId,
    baseDate: plan.baseDate,
    documents: plan.docs.size,
    authUsers: plan.authUsers.length,
    byCollection: counts,
    generators: GENERATORS.map((g) => ({ name: g.name, week: g.week, implemented: g.implemented })),
    valid: report.ok,
    errors: report.errors,
  };

  if (args.json) out(JSON.stringify(summary, null, 2));
  else {
    out(`Bus-It seed (${summary.mode}), base date ${plan.baseDate}`);
    for (const [k, n] of Object.entries(counts)) out(`  ${k.padEnd(20)} ${n}`);
    out(`  ${'auth users'.padEnd(20)} ${plan.authUsers.length}`);
    out(`  ${'TOTAL documents'.padEnd(20)} ${plan.docs.size}`);
    for (const g of GENERATORS)
      if (!g.implemented) out(`  generator "${g.name}" (week ${g.week}): TODO stub, skipped`);
    out(report.ok ? 'Validation: OK' : `Validation: ${report.errors.length} error(s)`);
    for (const e of report.errors.slice(0, 50)) errOut(`  - ${e}`);
  }
  if (!report.ok) return 1;
  if (args.dryRun) return 0;

  if (liveTarget) {
    const { writeLive } = await import('./writer-live.js');
    const res = await writeLive(plan, liveTarget);
    out(`Live write to project ${liveTarget.projectId} (create-only, nothing overwritten):`);
    for (const [k, c] of Object.entries(res.byKind).sort(([a], [b]) => a.localeCompare(b)))
      out(
        `  ${k.padEnd(22)} created ${String(c.created).padStart(5)}  skipped ${String(c.skipped).padStart(5)}  failed ${c.failed}`,
      );
    out(
      `  TOTAL created ${res.created}, skipped (already existed) ${res.skipped}, failed ${res.failed}`,
    );
    for (const f of res.failures) errOut(`  failed: ${f}`);
    return res.failed > 0 ? 1 : 0;
  }
  if (!target) return 0;

  const { writePlan } = await import('./writer.js');
  const res = await writePlan(plan, target, { auth: !args.noAuth });
  out(`Wrote ${res.docs} documents to ${target.firestoreHost} (project ${target.projectId}).`);
  if (!args.noAuth)
    out(
      `Auth emulator users: ${res.authCreated} created, ${res.authUpdated} updated. Password for email users: see support.ts DEMO_PASSWORD.`,
    );
  return 0;
}
