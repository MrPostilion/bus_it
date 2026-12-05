// Bundles functions into dist/ for deployment (docs/adr/0016).
// @bus-it/shared and zod are inlined, so the deployed package.json lists only runtime
// deps that Cloud Build can install from npm (it cannot resolve workspace packages).
import { build } from 'esbuild';
import { copyFileSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = ['firebase-admin', 'firebase-functions'];

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: external.flatMap((d) => [d, `${d}/*`]),
  banner: {
    // Allow bundled CJS dependencies to call require() inside an ESM bundle.
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});

const deployPkg = {
  name: 'bus-it-functions',
  private: true,
  type: 'module',
  main: 'index.js',
  engines: pkg.engines,
  dependencies: Object.fromEntries(external.map((d) => [d, pkg.dependencies[d]])),
};
writeFileSync('dist/package.json', JSON.stringify(deployPkg, null, 2) + '\n');

// Per-project params (e.g. BUSIT_ENV) live in functions/.env.<projectId>. The deploy source is
// dist/, so copy them there or the CLI never sees them and BUSIT_ENV falls back to `production`.
// Only non-secret params belong in these files; secrets use defineSecret (Secret Manager).
// .env.local (emulator) is deliberately not copied.
const envFiles = readdirSync('.').filter((f) => /^\.env\.busit-zm-[a-z]+$/.test(f));
for (const f of envFiles) copyFileSync(f, `dist/${f}`);

// eslint-disable-next-line no-console -- build script output
console.log(
  `functions bundle written to functions/dist (env files: ${envFiles.join(', ') || 'none'})`,
);
