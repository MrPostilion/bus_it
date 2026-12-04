import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    // Emulator tests need Java + running emulators; run via `npm run test:integration`.
    exclude: ['test/integration/**', 'node_modules/**'],
    environment: 'node',
  },
});
