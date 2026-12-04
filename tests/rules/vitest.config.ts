import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Rules tests share one emulator instance: run files sequentially. `root` is pinned to this
// package so the config works whether vitest is started here or from the repo root
// (emulators:exec runs from the repo root).
export default defineConfig({
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
