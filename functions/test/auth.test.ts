import { beforeEach, describe, expect, it } from 'vitest';
import { AppErrorCode, Collections, Role, UserStatus, type UserDoc } from '@bus-it/shared';
import * as auth from '../src/modules/auth/service.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator, seedStaff } from './helpers/fixtures.js';

let env: TestEnv;
const superAdmin = (uid = 'super1') => actor(Role.PLATFORM_SUPER_ADMIN, null, uid);
const ident = { phoneE164: '+260971234567', email: null, name: null };

beforeEach(() => {
  env = makeEnv();
});

describe('getMyProfile / updateMyProfile', () => {
  it('lazily creates a customer profile with the verified phone', async () => {
    const c = actor(Role.CUSTOMER, null, 'cust1');
    const p = await auth.getMyProfile(
      env.deps,
      { ...c, actor: { ...c.actor, verifiedPhone: '+260971234567' } },
      ident,
    );
    expect(p).toMatchObject({
      uid: 'cust1',
      role: Role.CUSTOMER,
      status: 'ACTIVE',
      phoneE164: '+260971234567',
      operatorId: null,
    });
    expect(p.permissions).toContain('booking:create.online');
    expect(env.store.peek<UserDoc>(Collections.USERS, 'cust1')?.claimsVersion).toBe(0);
    // second call does not recreate
    await auth.getMyProfile(env.deps, c, ident);
    expect(env.store.all(Collections.USERS)).toHaveLength(1);
  });

  it('staff profile includes operator name and MFA requirement', async () => {
    seedOperator(env.store, 'op1');
    seedStaff(env.store, 'a1', Role.OPERATOR_ADMIN, 'op1');
    const p = await auth.getMyProfile(env.deps, actor(Role.OPERATOR_ADMIN, 'op1', 'a1'), ident);
    expect(p).toMatchObject({ operatorId: 'op1', operatorName: 'Operator op1', mfaRequired: true });
  });

  it('updates own display name (mirrored to the employee record)', async () => {
    seedOperator(env.store, 'op1');
    seedStaff(env.store, 'a1', Role.TICKET_AGENT, 'op1');
    const p = await auth.updateMyProfile(
      env.deps,
      actor(Role.TICKET_AGENT, 'op1', 'a1'),
      { displayName: 'New Name' },
      ident,
    );
    expect(p.displayName).toBe('New Name');
    expect(
      env.store.peek<{ displayName: string }>(Collections.OPERATOR_EMPLOYEES, 'a1')?.displayName,
    ).toBe('New Name');
  });
});

describe('platform users', () => {
  const input = (over = {}) =>
    ({
      email: 'support@busit.test',
      displayName: 'Support One',
      role: Role.PLATFORM_SUPPORT,
      ...over,
    }) as never;

  it('only a super admin can create platform users; claims have no operatorId', async () => {
    expect(
      await codeOf(auth.createPlatformUser(env.deps, actor(Role.PLATFORM_SUPPORT, null), input())),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    expect(
      await codeOf(auth.createPlatformUser(env.deps, actor(Role.OPERATOR_ADMIN, 'op1'), input())),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    const out = await auth.createPlatformUser(env.deps, superAdmin(), input());
    expect(env.auth.claims.get(out.id)).toEqual({ role: Role.PLATFORM_SUPPORT, cv: 1 });
    expect(env.store.peek<UserDoc>(Collections.USERS, out.id)).toMatchObject({
      role: Role.PLATFORM_SUPPORT,
      operatorId: null,
    });
    expect(env.store.audits()[0]).toMatchObject({
      action: 'auth.createPlatformUser',
      operatorId: null,
    });
    expect(await codeOf(auth.createPlatformUser(env.deps, superAdmin(), input()))).toBe(
      AppErrorCode.ALREADY_EXISTS,
    );
  });

  it('deactivates platform users but not self or the last super admin', async () => {
    seedUser('super1', Role.PLATFORM_SUPER_ADMIN);
    seedUser('support1', Role.PLATFORM_SUPPORT);
    expect(
      await codeOf(
        auth.deactivatePlatformUser(env.deps, superAdmin('super1'), {
          uid: 'super1',
          reason: 'self please',
        }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    await auth.deactivatePlatformUser(env.deps, superAdmin('super1'), {
      uid: 'support1',
      reason: 'left team',
    });
    expect(env.store.peek<UserDoc>(Collections.USERS, 'support1')).toMatchObject({
      status: UserStatus.DEACTIVATED,
      claimsVersion: 2,
    });
    expect(env.auth.revoked).toContain('support1');
    // idempotent
    await auth.deactivatePlatformUser(env.deps, superAdmin('super1'), {
      uid: 'support1',
      reason: 'left team',
    });
    expect(env.store.audits()).toHaveLength(1);
    // last super admin protection (actor is a different, already-inactive-in-db admin)
    expect(
      await codeOf(
        auth.deactivatePlatformUser(env.deps, superAdmin('ghost'), {
          uid: 'super1',
          reason: 'last one',
        }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    // operator staff are not platform users
    seedOperator(env.store, 'op1');
    seedStaff(env.store, 'a1', Role.OPERATOR_ADMIN, 'op1');
    expect(
      await codeOf(
        auth.deactivatePlatformUser(env.deps, superAdmin('super1'), {
          uid: 'a1',
          reason: 'wrong tool',
        }),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
  });

  function seedUser(uid: string, role: Role) {
    env.store.seed(Collections.USERS, uid, {
      uid,
      role,
      operatorId: null,
      status: 'ACTIVE',
      displayName: uid,
      phoneE164: null,
      email: null,
      claimsVersion: 1,
      permissionGrants: [],
      permissionRevokes: [],
      mfaEnrolled: true,
      lastSeenAt: null,
    });
  }
});
