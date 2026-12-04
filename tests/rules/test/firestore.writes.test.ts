/**
 * Client write denial (ADR 0004): no client may create, update or delete ANY document,
 * including the most privileged staff of the owning tenant, platform super admins and the
 * owning customer. All writes go through callables (Admin SDK).
 *
 * Also guards coverage: every collection and subcollection name in @bus-it/shared must be
 * represented in the fixtures, so adding a collection forces a rules + test update.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Collections, Subcollections } from '@bus-it/shared';
import {
  ALL_PERSONAS,
  anon,
  ctxAs,
  createEnv,
  globalDocs,
  OP_A,
  personas,
  seed,
  staffOf,
  tenantDocs,
  type Persona,
} from '../src/fixtures.js';
import { deleteDoc, setDoc, siblingOf, updateDoc } from '../src/helpers.js';

const ALL_PATHS: string[] = [
  ...Object.keys(tenantDocs(OP_A)),
  ...Object.keys(globalDocs()),
  `users/${personas.customer1.uid}`,
  `users/${staffOf(OP_A, 'OPERATOR_ADMIN').uid}`,
];

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createEnv();
  await seed(env);
});

afterAll(async () => {
  await env.cleanup();
});

describe('fixture coverage of the schema', () => {
  const segments = (p: string): string[] => p.split('/');
  const topLevel = new Set(ALL_PATHS.map((p) => segments(p)[0]));
  const subLevel = new Set(
    ALL_PATHS.filter((p) => segments(p).length >= 4).map((p) => segments(p)[2]),
  );

  it('every top-level collection in Collections has a fixture document', () => {
    const missing = Object.values(Collections).filter((c) => !topLevel.has(c));
    expect(missing).toEqual([]);
  });

  it('every subcollection in Subcollections has a fixture document', () => {
    const missing = Object.values(Subcollections).filter((c) => !subLevel.has(c));
    expect(missing).toEqual([]);
  });
});

const writers: [string, () => Persona | null][] = [
  ['OPERATOR_ADMIN of the owning tenant (MFA)', () => staffOf(OP_A, 'OPERATOR_ADMIN')],
  ['TICKET_AGENT of the owning tenant', () => staffOf(OP_A, 'TICKET_AGENT')],
  ['CONDUCTOR of the owning tenant', () => staffOf(OP_A, 'CONDUCTOR')],
  ['PLATFORM_SUPER_ADMIN (MFA)', () => personas.superAdmin],
  ['owning customer', () => personas.customer1],
  ['anonymous', () => null],
];

describe.each(ALL_PATHS)('%s', (path) => {
  for (const [label, who] of writers) {
    const ctx = () => {
      const p = who();
      return p ? ctxAs(env, p) : anon(env);
    };

    it(`${label}: create denied`, async () => {
      await assertFails(setDoc(ctx(), siblingOf(path), { operatorId: OP_A, status: 'ACTIVE' }));
    });

    it(`${label}: overwrite (set) denied`, async () => {
      await assertFails(setDoc(ctx(), path, { operatorId: OP_A, status: 'TAMPERED' }));
    });

    it(`${label}: update denied`, async () => {
      await assertFails(updateDoc(ctx(), path, { status: 'TAMPERED' }));
    });

    it(`${label}: delete denied`, async () => {
      await assertFails(deleteDoc(ctx(), path));
    });
  }
});

describe('privilege escalation via users/{uid}', () => {
  it('a customer cannot give themselves a staff role', async () => {
    const ctx = ctxAs(env, personas.customer1);
    await assertFails(
      updateDoc(ctx, `users/${personas.customer1.uid}`, {
        role: 'OPERATOR_ADMIN',
        operatorId: OP_A,
      }),
    );
    await assertFails(
      updateDoc(ctx, `users/${personas.customer1.uid}`, { displayName: 'New name' }),
    );
  });

  it('a brand-new user cannot create their own users doc', async () => {
    const ctx = env.authenticatedContext('fresh_uid', {});
    await assertFails(
      setDoc(ctx, 'users/fresh_uid', {
        uid: 'fresh_uid',
        role: 'PLATFORM_SUPER_ADMIN',
        status: 'ACTIVE',
        claimsVersion: 0,
      }),
    );
  });

  it('staff cannot bump their own claimsVersion or clear their deactivation', async () => {
    await assertFails(
      updateDoc(ctxAs(env, personas.staleManagerA), `users/${personas.staleManagerA.uid}`, {
        claimsVersion: 1,
      }),
    );
    await assertFails(
      updateDoc(ctxAs(env, personas.deactivatedAgentA), `users/${personas.deactivatedAgentA.uid}`, {
        status: 'ACTIVE',
      }),
    );
  });

  it('nobody can suspend/activate an operator by writing the doc', async () => {
    for (const p of [staffOf(OP_A, 'OPERATOR_ADMIN'), personas.superAdmin]) {
      await assertFails(updateDoc(ctxAs(env, p), `operators/${OP_A}`, { status: 'SUSPENDED' }));
    }
  });

  it('no persona at all can write a seat (inventory)', async () => {
    for (const p of ALL_PERSONAS) {
      await assertFails(
        updateDoc(ctxAs(env, p), `trips/tripPub_${OP_A}/seats/1A`, {
          status: 'BOOKED',
          bookingId: 'x',
        }),
      );
    }
  });
});
