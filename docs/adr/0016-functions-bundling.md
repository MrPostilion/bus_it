# ADR 0016: Bundle functions with esbuild for deployment

**Status:** Accepted

## Context

`firebase deploy` uploads the functions source directory and Cloud Build runs `npm install` from its `package.json`. It cannot resolve the workspace package `@bus-it/shared`.

## Decision

`npm run build:functions` builds `packages/shared`, type-checks functions (`tsc --noEmit`), then `functions/esbuild.config.mjs` bundles `src/index.ts` (with `@bus-it/shared` and `zod` inlined) into `functions/dist/index.js` (ESM, Node 22) and writes `functions/dist/package.json` listing only `firebase-admin` and `firebase-functions`. `firebase.json` points `functions.source` at `functions/dist` and runs the build as `predeploy`. `@bus-it/shared` is a devDependency of functions.

## Consequences

- The emulator also loads `functions/dist`: rebuild (or run esbuild in watch mode) after changes.
- Source maps ship with the bundle for readable stack traces.
