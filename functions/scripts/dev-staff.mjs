// DEV ONLY: bundles scripts/dev-staff.ts (which reuses the real inviteEmployee service) into a
// temporary file and runs it with the given arguments. See dev-staff.ts for usage and guards.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'busit-dev-staff-'));
const outfile = join(dir, 'dev-staff.cjs');
try {
  await build({
    entryPoints: ['scripts/dev-staff.ts'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile,
    external: ['firebase-admin', 'firebase-functions'],
    nodePaths: [join(process.cwd(), 'node_modules'), join(process.cwd(), '..', 'node_modules')],
    logLevel: 'error',
  });
  const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_PATH: [
        join(process.cwd(), 'node_modules'),
        join(process.cwd(), '..', 'node_modules'),
      ].join(process.platform === 'win32' ? ';' : ':'),
    },
  });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
