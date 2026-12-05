/**
 * Normalises Next's standalone output for the Firebase App Hosting Next.js adapter.
 *
 * Run from an app directory (apps/<app>) after `next build`; every web app's build script calls it.
 *
 * In this npm workspace Next roots `.next/standalone` at the repository root, so the app's server
 * lands in `standalone/apps/<app>/`. The App Hosting adapter reads
 * `standalone/.next/routes-manifest.json` and does not look inside `apps/<app>/`, so this moves
 * `.next`, `server.js` and `package.json` up one level. Hoisted `node_modules` already sit at the
 * standalone root, so module resolution from the moved `server.js` still works.
 *
 * Idempotent: exits 0 with nothing to do; exits 1 if the manifest is still missing afterwards.
 */
import { existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';

const appDir = process.cwd();
const standalone = path.join(appDir, '.next', 'standalone');
const nested = path.join(standalone, 'apps', path.basename(appDir));
const manifest = path.join(standalone, '.next', 'routes-manifest.json');

if (!existsSync(standalone) || existsSync(manifest) || !existsSync(nested)) process.exit(0);

for (const entry of ['.next', 'server.js', 'package.json']) {
  const from = path.join(nested, entry);
  if (!existsSync(from)) continue;
  const to = path.join(standalone, entry);
  rmSync(to, { recursive: true, force: true });
  renameSync(from, to);
}
rmSync(path.join(standalone, 'apps'), { recursive: true, force: true });

if (!existsSync(manifest)) {
  // eslint-disable-next-line no-console -- build script output
  console.error(`normalize-standalone: ${manifest} still missing`);
  process.exit(1);
}
