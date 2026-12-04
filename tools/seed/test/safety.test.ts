import { describe, expect, it } from 'vitest';
import { assertEmulatorOnly, SeedSafetyError } from '../src/safety.js';
import { main } from '../src/main.js';

const ok = {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
};

describe('assertEmulatorOnly (fail closed)', () => {
  it('accepts emulator hosts with the default demo project', () => {
    expect(assertEmulatorOnly(ok).projectId).toBe('demo-bus-it');
    expect(assertEmulatorOnly({ ...ok, GCLOUD_PROJECT: 'bus-it-dev' }).projectId).toBe(
      'bus-it-dev',
    );
    expect(assertEmulatorOnly(ok, 'demo-other').projectId).toBe('demo-other');
  });

  it('refuses when FIRESTORE_EMULATOR_HOST is missing', () => {
    expect(() => assertEmulatorOnly({})).toThrow(SeedSafetyError);
    expect(() => assertEmulatorOnly({ FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' })).toThrow(
      /FIRESTORE_EMULATOR_HOST/,
    );
  });

  it('refuses when the Auth emulator is missing unless auth is skipped', () => {
    const env = { FIRESTORE_EMULATOR_HOST: 'localhost:8080' };
    expect(() => assertEmulatorOnly(env)).toThrow(/FIREBASE_AUTH_EMULATOR_HOST/);
    expect(assertEmulatorOnly(env, undefined, { requireAuth: false }).authHost).toBeNull();
  });

  it('refuses non-local hosts', () => {
    expect(() =>
      assertEmulatorOnly({ ...ok, FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' }),
    ).toThrow(/not a local address/);
    expect(() => assertEmulatorOnly({ ...ok, FIRESTORE_EMULATOR_HOST: '10.0.0.5:8080' })).toThrow(
      SeedSafetyError,
    );
    expect(() => assertEmulatorOnly({ ...ok, FIRESTORE_EMULATOR_HOST: 'localhost' })).toThrow(
      /host:port/,
    );
  });

  it('refuses real project ids', () => {
    expect(() => assertEmulatorOnly(ok, 'bus-it-prod')).toThrow(/not a demo id/);
    expect(() => assertEmulatorOnly({ ...ok, GCLOUD_PROJECT: 'bus-it-staging' })).toThrow(
      SeedSafetyError,
    );
    expect(() => assertEmulatorOnly(ok, 'demo-')).toThrow(SeedSafetyError);
  });

  it('refuses conflicting project ids, credentials and production mode', () => {
    expect(() => assertEmulatorOnly({ ...ok, GCLOUD_PROJECT: 'demo-a' }, 'demo-b')).toThrow(
      /conflicting/,
    );
    expect(() => assertEmulatorOnly({ ...ok, GOOGLE_APPLICATION_CREDENTIALS: '/x.json' })).toThrow(
      /CREDENTIALS/,
    );
    expect(() => assertEmulatorOnly({ ...ok, NODE_ENV: 'production' })).toThrow(/production/);
  });

  it('a non-dry-run main() throws before building anything when no emulator is configured', async () => {
    await expect(main([], {})).rejects.toBeInstanceOf(SeedSafetyError);
  });
});
