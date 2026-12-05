import { describe, expect, it } from 'vitest';
import { Collections } from '@bus-it/shared';
import { main } from '../src/main.js';
import { buildPlan } from '../src/plan.js';
import { assertLiveDevTarget, SeedSafetyError, LIVE_ALLOWED_PROJECTS } from '../src/safety.js';
import { DEMO_PASSWORD } from '../src/support.js';
import { validatePlan } from '../src/validate.js';
import { assertLivePlanSafe, LIVE_ROOTS, writeLiveDocs, type LiveDb } from '../src/writer-live.js';

const P = 'busit-zm-dev';
const ok = { project: P, confirm: P };

describe('assertLiveDevTarget (fail closed)', () => {
  it('accepts exactly busit-zm-dev with a matching confirm', () => {
    expect(assertLiveDevTarget({}, ok).projectId).toBe(P);
    expect(LIVE_ALLOWED_PROJECTS).toEqual([P]);
    expect(assertLiveDevTarget({ GCLOUD_PROJECT: P }, ok).projectId).toBe(P);
  });

  it('refuses production-looking ids, even if the allow-list is edited', () => {
    for (const id of ['bus-it-prod', 'prod', 'busit-prod', 'busit_production', 'production-x']) {
      expect(() => assertLiveDevTarget({}, { project: id, confirm: id })).toThrow(SeedSafetyError);
      expect(() => assertLiveDevTarget({}, { project: id, confirm: id, allowList: [id] })).toThrow(
        /production/,
      );
    }
  });

  it('refuses unknown project ids (including emulator-style ones)', () => {
    for (const id of ['bus-it-dev', 'demo-bus-it', 'busit-zm-dev2', 'BUSIT-ZM-DEV', 'other']) {
      expect(() => assertLiveDevTarget({}, { project: id, confirm: id })).toThrow(/allow-list/);
    }
  });

  it('refuses a missing project, missing confirm or mismatched confirm', () => {
    expect(() => assertLiveDevTarget({}, {})).toThrow(/--project/);
    expect(() => assertLiveDevTarget({}, { project: P })).toThrow(/--confirm/);
    expect(() => assertLiveDevTarget({}, { project: P, confirm: 'busit-zm-dev ' })).toThrow(
      /--confirm/,
    );
    expect(() => assertLiveDevTarget({}, { project: P, confirm: 'bus-it-dev' })).toThrow(
      SeedSafetyError,
    );
  });

  it('refuses --live together with an emulator host (ambiguous target)', () => {
    expect(() => assertLiveDevTarget({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }, ok)).toThrow(
      /ambiguous/,
    );
    expect(() =>
      assertLiveDevTarget({ FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' }, ok),
    ).toThrow(/ambiguous/);
  });

  it('refuses NODE_ENV=production and conflicting env project ids', () => {
    expect(() => assertLiveDevTarget({ NODE_ENV: 'production' }, ok)).toThrow(SeedSafetyError);
    expect(() => assertLiveDevTarget({ GCLOUD_PROJECT: 'bus-it-prod' }, ok)).toThrow(/conflicts/);
  });

  it('the CLI refuses before building or writing anything', async () => {
    await expect(main(['--live', '--dry-run', '--project', P], {})).rejects.toThrow(/--confirm/);
    await expect(
      main(['--live', '--project', 'bus-it-prod', '--confirm', 'bus-it-prod'], {}),
    ).rejects.toThrow(/production/);
    await expect(
      main(['--live', '--project', P, '--confirm', P], { FIRESTORE_EMULATOR_HOST: 'localhost:1' }),
    ).rejects.toThrow(/ambiguous/);
  });

  it('CLI --live --dry-run validates the live plan without writing', async () => {
    expect(await main(['--live', '--dry-run', '--project', P, '--confirm', P, '--json'], {})).toBe(
      0,
    );
  });
});

describe('live plan excludes everything person-related', () => {
  const plan = buildPlan({ live: true, baseDate: '2026-12-05' });

  it('validates', () => {
    expect(validatePlan(plan).errors).toEqual([]);
  });

  it('has no Auth users and no users, employees or push tokens', () => {
    expect(plan.authUsers).toEqual([]);
    const roots = new Set([...plan.docs.keys()].map((p) => p.split('/')[0]));
    for (const forbidden of [Collections.USERS, Collections.OPERATOR_EMPLOYEES, 'pushTokens'])
      expect(roots.has(forbidden)).toBe(false);
    for (const r of roots) expect(LIVE_ROOTS).toContain(r);
  });

  it('has no employee unique keys, crew locks, default crew, trip crew or demo password', () => {
    const json = JSON.stringify([...plan.docs.values()]);
    expect(json).not.toContain(DEMO_PASSWORD);
    expect(json).not.toContain('CREW__');
    expect(json).not.toMatch(/"employeeNo|u-sunrise|u-lynx|u-meridian|u-customer/);
    for (const d of plan.docs.values()) {
      if (d.kind === Collections.BUSES) {
        expect(d.data.defaultDriverUid).toBeNull();
        expect(d.data.defaultConductorUid).toBeNull();
      }
      if (d.kind === Collections.TRIPS) expect(d.data.crewUids).toEqual([]);
    }
    expect(() => assertLivePlanSafe(plan)).not.toThrow();
  });

  it('the writer refuses an emulator (people) plan', () => {
    expect(() => assertLivePlanSafe(buildPlan({ baseDate: '2026-12-05' }))).toThrow(/live mode/);
    const bad = buildPlan({ live: true, baseDate: '2026-12-05' });
    bad.docs.set('users/u-x', { path: 'users/u-x', kind: 'users', data: {} });
    expect(() => assertLivePlanSafe(bad)).toThrow(/not allowed/);
  });
});

describe('writeLiveDocs (create-only, skips existing)', () => {
  function fakeDb(existing: Set<string>) {
    const calls = { create: [] as string[], other: 0 };
    const db: LiveDb = {
      doc: (path) => path,
      bulkWriter: () => {
        let handler: (e: { code: number; failedAttempts: number }) => boolean = () => false;
        return {
          create: (ref, _data) => {
            calls.create.push(ref as string);
            if (existing.has(ref as string)) {
              expect(handler({ code: 6, failedAttempts: 1 })).toBe(false);
              return Promise.reject({ code: 6 });
            }
            return Promise.resolve({});
          },
          onWriteError: (fn) => {
            handler = fn;
          },
          close: () => Promise.resolve(),
        };
      },
    };
    return { db, calls };
  }

  it('uses create() only, counts skipped and created, and overwrites nothing', async () => {
    const plan = buildPlan({ live: true, baseDate: '2026-12-05' });
    const existing = new Set(['cities/lusaka', 'operators/op-sunrise']);
    const { db, calls } = fakeDb(existing);
    const res = await writeLiveDocs(plan, db);
    expect(calls.create.length).toBe(plan.docs.size);
    expect(res.skipped).toBe(2);
    expect(res.created).toBe(plan.docs.size - 2);
    expect(res.failed).toBe(0);
    expect(res.byKind[Collections.CITIES]).toEqual({ created: 9, skipped: 1, failed: 0 });
  });

  it('reports non-ALREADY_EXISTS errors as failures (path and code only)', async () => {
    const plan = buildPlan({ live: true, baseDate: '2026-12-05' });
    const db: LiveDb = {
      doc: (p) => p,
      bulkWriter: () => ({
        create: () => Promise.reject({ code: 7, message: 'secret detail' }),
        onWriteError: () => undefined,
        close: () => Promise.resolve(),
      }),
    };
    const res = await writeLiveDocs(plan, db);
    expect(res.failed).toBe(plan.docs.size);
    expect(res.failures.join('\n')).not.toContain('secret detail');
  });
});
