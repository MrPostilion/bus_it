#!/usr/bin/env node
import { main } from './main.js';
import { SeedSafetyError } from './safety.js';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    const msg =
      e instanceof SeedSafetyError ? e.message : `Seed failed: ${(e as Error).stack ?? String(e)}`;
    process.stderr.write(`${msg}\n`);
    process.exitCode = e instanceof SeedSafetyError ? 2 : 1;
  },
);
