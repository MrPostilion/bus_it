import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  OPERATOR_TRANSITIONS,
  OperatorStatus,
  Role,
  UserStatus,
  canOperatorTransition,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type UserDoc,
} from '@bus-it/shared';
import * as ops from '../src/modules/operators/service.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';

let env: TestEnv;
const platform = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'super');
const customer = (uid = 'cust1') => actor(Role.CUSTOMER, null, uid);

const profile = (over: Record<string, unknown> = {}) => ({
  name: 'Mazhandu Family Bus',
  tradingName: null,
  slug: 'mazhandu',
  registrationNumber: '120200012345',
  tpin: null,
  roadServicePermitNumber: null,
  contactEmail: 'ops@mazhandu.test',
  contactPhoneE164: '+260971234567',
  physicalAddress: 'Lusaka',
  ...over,
});

const createInput = (over: Record<string, unknown> = {}) => ({
  ...profile(),
  initialAdmin: { email: 'boss@mazhandu.test', displayName: 'Boss' },
  activateImmediately: false,
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
  ...over,
});

beforeEach(() => {
  env = makeEnv();
});

describe('operator state machine', () => {
  it('allows only the documented transitions', () => {
    const S = OperatorStatus;
    expect(canOperatorTransition(S.PENDING_APPROVAL, S.ACTIVE)).toBe(true);
    expect(canOperatorTransition(S.ACTIVE, S.SUSPENDED)).toBe(true);
    expect(canOperatorTransition(S.SUSPENDED, S.ACTIVE)).toBe(true);
    expect(canOperatorTransition(S.PENDING_APPROVAL, S.SUSPENDED)).toBe(false);
    expect(canOperatorTransition(S.DEACTIVATED, S.ACTIVE)).toBe(false);
    expect(OPERATOR_TRANSITIONS[S.DEACTIVATED]).toEqual([]);
  });
});

describe('createOperator', () => {
  it('creates a PENDING operator with unique keys, admin docs and an audit entry; no claims yet', async () => {
    const out = await ops.createOperator(env.deps, platform(), createInput() as never);
    expect(out.status).toBe('PENDING_APPROVAL');
    expect(out.passwordSetupLink).toContain('boss%40mazhandu.test');
    expect(env.auth.claims.size).toBe(0);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'operatorSlug__global__MAZHANDU')).toBe(true);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'operatorRegNo__global__120200012345')).toBe(
      true,
    );
    const admin = env.store.peek<UserDoc>(Collections.USERS, out.initialAdminUid)!;
    expect(admin).toMatchObject({
      role: Role.OPERATOR_ADMIN,
      operatorId: out.id,
      status: UserStatus.INVITED,
    });
    expect(env.store.audits()[0]).toMatchObject({
      action: 'operators.create',
      crossTenant: true,
      operatorId: out.id,
    });
  });

  it('activateImmediately sets claims {role, operatorId, cv} matching users.claimsVersion', async () => {
    const out = await ops.createOperator(
      env.deps,
      platform(),
      createInput({ activateImmediately: true }) as never,
    );
    expect(out.status).toBe('ACTIVE');
    const user = env.store.peek<UserDoc>(Collections.USERS, out.initialAdminUid)!;
    expect(env.auth.claims.get(out.initialAdminUid)).toEqual({
      role: Role.OPERATOR_ADMIN,
      operatorId: out.id,
      cv: user.claimsVersion,
    });
    expect(env.auth.revoked).toContain(out.initialAdminUid);
  });

  it('duplicate slug or registration number -> DUPLICATE_CODE and nothing is written', async () => {
    await ops.createOperator(env.deps, platform(), createInput() as never);
    const dupSlug = createInput({
      registrationNumber: 'OTHER',
      initialAdmin: { email: 'b@x.test', displayName: 'B' },
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
    });
    expect(await codeOf(ops.createOperator(env.deps, platform(), dupSlug as never))).toBe(
      AppErrorCode.DUPLICATE_CODE,
    );
    expect(env.store.all(Collections.OPERATORS)).toHaveLength(1);
  });

  it('is idempotent on the key: replay returns the same operator, a changed body is rejected', async () => {
    const a = await ops.createOperator(env.deps, platform(), createInput() as never);
    const b = await ops.createOperator(env.deps, platform(), createInput() as never);
    expect(b.id).toBe(a.id);
    expect(env.store.all(Collections.OPERATORS)).toHaveLength(1);
    expect(
      await codeOf(
        ops.createOperator(env.deps, platform(), createInput({ name: 'Other' }) as never),
      ),
    ).toBe(AppErrorCode.IDEMPOTENCY_KEY_REUSED);
  });

  it('refuses an initial admin who already holds a staff role', async () => {
    env.auth.addUser('u9', { email: 'boss@mazhandu.test', roleClaim: Role.TICKET_AGENT });
    expect(await codeOf(ops.createOperator(env.deps, platform(), createInput() as never))).toBe(
      AppErrorCode.ALREADY_EXISTS,
    );
  });
});

describe('submitApplication -> approve', () => {
  const who = { email: 'applicant@x.test', emailVerified: true, displayName: 'Applicant' };
  const appInput = () => ({ ...profile(), idempotencyKey: '33333333-3333-4333-8333-333333333333' });

  it('requires a verified email and a role-less caller', async () => {
    expect(
      await codeOf(
        ops.submitApplication(env.deps, customer(), appInput() as never, {
          ...who,
          emailVerified: false,
        }),
      ),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    expect(
      await codeOf(
        ops.submitApplication(env.deps, actor(Role.TICKET_AGENT, 'op1'), appInput() as never, who),
      ),
    ).toBe(AppErrorCode.ALREADY_EXISTS);
  });

  it('creates a PENDING operator; approval activates it and issues admin claims with bumped cv', async () => {
    const sub = await ops.submitApplication(env.deps, customer('cust1'), appInput() as never, who);
    expect(sub.status).toBe('PENDING_APPROVAL');
    expect(env.auth.claims.size).toBe(0);
    // cannot apply twice
    expect(
      await codeOf(
        ops.submitApplication(
          env.deps,
          customer('cust1'),
          {
            ...appInput(),
            idempotencyKey: '44444444-4444-4444-8444-444444444444',
            slug: 'second',
            registrationNumber: '2',
          } as never,
          who,
        ),
      ),
    ).toBe(AppErrorCode.ALREADY_EXISTS);

    const res = await ops.approveOperator(env.deps, platform(), { operatorId: sub.id });
    expect(res.status).toBe('ACTIVE');
    const user = env.store.peek<UserDoc>(Collections.USERS, 'cust1')!;
    expect(user).toMatchObject({
      role: Role.OPERATOR_ADMIN,
      operatorId: sub.id,
      status: 'ACTIVE',
      claimsVersion: 1,
    });
    expect(env.auth.claims.get('cust1')).toEqual({
      role: Role.OPERATOR_ADMIN,
      operatorId: sub.id,
      cv: 1,
    });
    expect(env.auth.revoked).toContain('cust1');
    expect(
      env.store.peek<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, 'cust1')?.status,
    ).toBe('ACTIVE');
    expect(env.store.audits().map((a) => a.action)).toEqual([
      'operators.submitApplication',
      'operators.approve',
    ]);
    expect(env.store.audits()[1]).toMatchObject({
      crossTenant: true,
      before: { status: 'PENDING_APPROVAL' },
    });
  });

  it('approve is idempotent and does not bump cv a second time', async () => {
    const sub = await ops.submitApplication(env.deps, customer('cust1'), appInput() as never, who);
    await ops.approveOperator(env.deps, platform(), { operatorId: sub.id });
    const again = await ops.approveOperator(env.deps, platform(), { operatorId: sub.id });
    expect(again.status).toBe('ACTIVE');
    expect(env.store.peek<UserDoc>(Collections.USERS, 'cust1')?.claimsVersion).toBe(1);
    expect(env.store.audits().filter((a) => a.action === 'operators.approve')).toHaveLength(1);
  });

  it('cannot approve a suspended operator (use reactivate)', async () => {
    seedOperator(env.store, 'op1', OperatorStatus.SUSPENDED);
    expect(await codeOf(ops.approveOperator(env.deps, platform(), { operatorId: 'op1' }))).toBe(
      AppErrorCode.INVALID_STATE_TRANSITION,
    );
  });

  it('unknown operator -> NOT_FOUND', async () => {
    expect(await codeOf(ops.approveOperator(env.deps, platform(), { operatorId: 'nope' }))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });
});

describe('suspend / reactivate', () => {
  it('toggles ACTIVE <-> SUSPENDED with reasons and audits', async () => {
    seedOperator(env.store, 'op1');
    expect(
      await ops.suspendOperator(env.deps, platform(), { operatorId: 'op1', reason: 'unpaid fees' }),
    ).toEqual({
      id: 'op1',
      status: 'SUSPENDED',
    });
    // idempotent
    await ops.suspendOperator(env.deps, platform(), { operatorId: 'op1', reason: 'unpaid fees' });
    expect(env.store.audits()).toHaveLength(1);
    expect(env.store.peek<OperatorDoc>(Collections.OPERATORS, 'op1')?.statusReason).toBe(
      'unpaid fees',
    );
    await ops.reactivateOperator(env.deps, platform(), { operatorId: 'op1', reason: 'paid' });
    expect(env.store.peek<OperatorDoc>(Collections.OPERATORS, 'op1')?.status).toBe('ACTIVE');
    expect(env.store.audits().map((a) => a.action)).toEqual([
      'operators.suspend',
      'operators.reactivate',
    ]);
  });

  it('cannot suspend a pending operator or reactivate it; repeating the same target is a no-op', async () => {
    seedOperator(env.store, 'p', OperatorStatus.PENDING_APPROVAL);
    seedOperator(env.store, 'a', OperatorStatus.ACTIVE);
    expect(
      await codeOf(
        ops.suspendOperator(env.deps, platform(), { operatorId: 'p', reason: 'because' }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    expect(
      await codeOf(
        ops.reactivateOperator(env.deps, platform(), { operatorId: 'p', reason: 'because' }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    await expect(
      ops.reactivateOperator(env.deps, platform(), { operatorId: 'a', reason: 'because' }),
    ).resolves.toEqual({
      id: 'a',
      status: 'ACTIVE',
    });
    expect(env.store.audits()).toHaveLength(0);
  });
});

describe('updateOperator', () => {
  beforeEach(() => {
    seedOperator(env.store, 'op1');
    seedOperator(env.store, 'op2');
  });
  const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1');

  it('operator admin edits own profile; settings are patched, not reset', async () => {
    await ops.updateOperator(env.deps, admin1(), {
      name: 'New',
      settings: { bookingOpenDaysAhead: 30 },
    } as never);
    const doc = env.store.peek<OperatorDoc>(Collections.OPERATORS, 'op1')!;
    expect(doc.name).toBe('New');
    expect(doc.settings).toEqual({
      bookingOpenDaysAhead: 30,
      onlineBookingCloseMinutes: 30,
      counterBookingCloseMinutes: 5,
      supportPhoneE164: null,
    });
    expect(env.store.audits()[0]).toMatchObject({
      action: 'operators.update',
      crossTenant: false,
      before: { name: 'Operator op1' },
    });
  });

  it('operator admin cannot target another operator or change slug / registration number', async () => {
    expect(
      await codeOf(
        ops.updateOperator(env.deps, admin1(), { targetOperatorId: 'op2', name: 'x' } as never),
      ),
    ).toBe(AppErrorCode.TENANT_MISMATCH);
    expect(
      await codeOf(ops.updateOperator(env.deps, admin1(), { slug: 'new-slug' } as never)),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    // sending the unchanged value is fine (full-form submits)
    await expect(
      ops.updateOperator(env.deps, admin1(), { slug: 'op-op1' } as never),
    ).resolves.toEqual({ id: 'op1' });
  });

  it('platform changes slug (re-pointing the unique key) and is audited cross-tenant', async () => {
    await ops.updateOperator(env.deps, platform(), {
      targetOperatorId: 'op1',
      slug: 'fresh',
    } as never);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'operatorSlug__global__FRESH')).toBe(true);
    expect(env.store.audits()[0]).toMatchObject({ crossTenant: true });
    // a slug held by another operator is rejected
    await ops.updateOperator(env.deps, platform(), {
      targetOperatorId: 'op2',
      slug: 'taken',
    } as never);
    expect(
      await codeOf(
        ops.updateOperator(env.deps, platform(), {
          targetOperatorId: 'op1',
          slug: 'taken',
        } as never),
      ),
    ).toBe(AppErrorCode.DUPLICATE_CODE);
  });

  it('platform without targetOperatorId gets VALIDATION_FAILED', async () => {
    expect(await codeOf(ops.updateOperator(env.deps, platform(), { name: 'x' } as never))).toBe(
      AppErrorCode.VALIDATION_FAILED,
    );
  });
});
