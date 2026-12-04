import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  ASSIGNABLE_ROLES,
  Collections,
  OperatorStatus,
  Permission,
  Role,
  UserStatus,
  type OperatorEmployeeDoc,
  type UserDoc,
} from '@bus-it/shared';
import * as emp from '../src/modules/operators/employees.js';
import {
  assertCanAssignRole,
  assertGrantable,
  claimsFor,
  sanitiseGrants,
} from '../src/modules/operators/role-rules.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator, seedStaff } from './helpers/fixtures.js';
import { resolvePermissions } from '@bus-it/shared';

let env: TestEnv;
const KEY = () => crypto.randomUUID();
const admin = (op = 'op1', uid = 'admin1') => actor(Role.OPERATOR_ADMIN, op, uid);
const platform = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'super');

const invite = (over: Record<string, unknown> = {}) =>
  ({
    role: Role.TICKET_AGENT,
    displayName: 'Agent One',
    email: 'agent1@x.test',
    idempotencyKey: KEY(),
    ...over,
  }) as never;

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedStaff(env.store, 'admin1', Role.OPERATOR_ADMIN, 'op1');
  seedStaff(env.store, 'admin2', Role.OPERATOR_ADMIN, 'op1');
  seedStaff(env.store, 'other-admin', Role.OPERATOR_ADMIN, 'op2');
});

describe('role assignment rules (pure)', () => {
  it('operator admin may assign operator roles but never platform roles', () => {
    for (const r of [
      Role.OPERATOR_ADMIN,
      Role.OPERATOR_MANAGER,
      Role.TICKET_AGENT,
      Role.DRIVER,
      Role.CONDUCTOR,
      Role.PARCEL_AGENT,
    ]) {
      expect(() => assertCanAssignRole(Role.OPERATOR_ADMIN, r)).not.toThrow();
    }
    for (const r of [Role.PLATFORM_SUPER_ADMIN, Role.PLATFORM_SUPPORT, Role.CUSTOMER]) {
      expect(() => assertCanAssignRole(Role.OPERATOR_ADMIN, r)).toThrow(/cannot be assigned/);
    }
  });

  it('roles without assignment rights assign nothing; super admin never assigns platform roles via employee flow', () => {
    for (const r of [
      Role.OPERATOR_MANAGER,
      Role.TICKET_AGENT,
      Role.DRIVER,
      Role.PLATFORM_SUPPORT,
      Role.CUSTOMER,
    ]) {
      expect(ASSIGNABLE_ROLES[r]).toEqual([]);
      expect(() => assertCanAssignRole(r, Role.TICKET_AGENT)).toThrow();
    }
    expect(() => assertCanAssignRole(Role.PLATFORM_SUPER_ADMIN, Role.PLATFORM_SUPPORT)).toThrow();
    expect(() => assertCanAssignRole(Role.PLATFORM_SUPER_ADMIN, Role.OPERATOR_ADMIN)).not.toThrow();
  });

  it('claims shape: operator roles carry operatorId, platform roles do not', () => {
    expect(claimsFor(Role.TICKET_AGENT, 'op1', 4)).toEqual({
      role: Role.TICKET_AGENT,
      operatorId: 'op1',
      cv: 4,
    });
    expect(claimsFor(Role.PLATFORM_SUPPORT, null, 2)).toEqual({
      role: Role.PLATFORM_SUPPORT,
      cv: 2,
    });
  });

  it('grants must be held by the actor; platform-only permissions are stripped', () => {
    const perms = resolvePermissions(Role.OPERATOR_ADMIN);
    expect(() => assertGrantable(perms, [Permission.SEAT_BLOCK])).not.toThrow();
    expect(() => assertGrantable(perms, [Permission.COMMISSION_MANAGE])).toThrow();
    expect(
      sanitiseGrants([Permission.CITY_MANAGE, Permission.SEAT_BLOCK, Permission.SEAT_BLOCK]),
    ).toEqual([Permission.SEAT_BLOCK]);
  });
});

describe('inviteEmployee', () => {
  it('creates auth user, user + employee docs, audit, claims with cv, token revocation', async () => {
    const out = await emp.inviteEmployee(env.deps, admin(), invite({ employeeNumber: 'E1' }));
    const uid = out.uid;
    expect(env.store.peek<UserDoc>(Collections.USERS, uid)).toMatchObject({
      role: Role.TICKET_AGENT,
      operatorId: 'op1',
      status: 'ACTIVE',
      claimsVersion: 1,
    });
    expect(
      env.store.peek<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, uid)?.employeeNumber,
    ).toBe('E1');
    expect(env.auth.claims.get(uid)).toEqual({ role: Role.TICKET_AGENT, operatorId: 'op1', cv: 1 });
    expect(env.auth.revoked).toContain(uid);
    expect(out.passwordSetupLink).toBeTruthy();
    expect(env.store.has(Collections.UNIQUE_KEYS, 'employeeNo__op1__E1')).toBe(true);
    expect(env.store.audits()[0]).toMatchObject({
      action: 'operators.inviteEmployee',
      operatorId: 'op1',
      actorUid: 'admin1',
    });
  });

  it('crew sign in by phone and get no password link', async () => {
    const out = await emp.inviteEmployee(
      env.deps,
      admin(),
      invite({ role: Role.DRIVER, email: undefined, phoneE164: '+260971000001' }),
    );
    expect(out.passwordSetupLink).toBeNull();
    expect((await env.auth.getUserByPhone('+260971000001'))?.uid).toBe(out.uid);
  });

  it('is idempotent on the key (no second user, same result)', async () => {
    const input = invite();
    const a = await emp.inviteEmployee(env.deps, admin(), input);
    const b = await emp.inviteEmployee(env.deps, admin(), input);
    expect(b.uid).toBe(a.uid);
    expect(env.store.all(Collections.OPERATOR_EMPLOYEES)).toHaveLength(4);
  });

  it('operator admin cannot invite a platform role', async () => {
    expect(
      await codeOf(
        emp.inviteEmployee(env.deps, admin(), invite({ role: Role.PLATFORM_SUPER_ADMIN })),
      ),
    ).toBe(AppErrorCode.ROLE_NOT_ASSIGNABLE);
    expect(env.auth.users.size).toBe(0);
  });

  it('operator admin cannot invite into another operator', async () => {
    expect(
      await codeOf(emp.inviteEmployee(env.deps, admin(), invite({ targetOperatorId: 'op2' }))),
    ).toBe(AppErrorCode.TENANT_MISMATCH);
  });

  it('manager and agents cannot assign roles at all', async () => {
    expect(
      await codeOf(emp.inviteEmployee(env.deps, actor(Role.OPERATOR_MANAGER, 'op1'), invite())),
    ).toBe(AppErrorCode.ROLE_NOT_ASSIGNABLE);
  });

  it('platform admin invites into a target operator (cross-tenant audit) and must supply it', async () => {
    expect(await codeOf(emp.inviteEmployee(env.deps, platform(), invite()))).toBe(
      AppErrorCode.VALIDATION_FAILED,
    );
    await emp.inviteEmployee(env.deps, platform(), invite({ targetOperatorId: 'op2' }));
    expect(env.store.audits()[0]).toMatchObject({ crossTenant: true, operatorId: 'op2' });
  });

  it('refuses suspended operators, existing staff and duplicate employee numbers', async () => {
    seedOperator(env.store, 'sus', OperatorStatus.SUSPENDED);
    seedStaff(env.store, 'sadmin', Role.OPERATOR_ADMIN, 'sus');
    expect(
      await codeOf(emp.inviteEmployee(env.deps, actor(Role.OPERATOR_ADMIN, 'sus'), invite())),
    ).toBe(AppErrorCode.OPERATOR_NOT_ACTIVE);
    env.auth.addUser('x1', { email: 'taken@x.test', roleClaim: Role.DRIVER });
    expect(
      await codeOf(emp.inviteEmployee(env.deps, admin(), invite({ email: 'taken@x.test' }))),
    ).toBe(AppErrorCode.ALREADY_EXISTS);
    await emp.inviteEmployee(env.deps, admin(), invite({ employeeNumber: 'E1' }));
    expect(
      await codeOf(
        emp.inviteEmployee(env.deps, admin(), invite({ email: 'b@x.test', employeeNumber: 'e-1' })),
      ),
    ).toBe(AppErrorCode.DUPLICATE_CODE);
  });

  it('home station must belong to the operator or be shared', async () => {
    env.store.seed(Collections.STATIONS, 'foreign', {
      id: 'foreign',
      operatorId: 'op2',
      status: 'ACTIVE',
    });
    expect(
      await codeOf(emp.inviteEmployee(env.deps, admin(), invite({ homeStationId: 'foreign' }))),
    ).toBe(AppErrorCode.NOT_FOUND);
  });

  it('promotes an existing customer, bumping their claimsVersion', async () => {
    env.auth.addUser('cust', { email: 'cust@x.test' });
    seedStaff(env.store, 'cust', Role.CUSTOMER, 'op1');
    env.store.seed(Collections.USERS, 'cust', {
      ...env.store.peek(Collections.USERS, 'cust')!,
      role: Role.CUSTOMER,
      operatorId: null,
      claimsVersion: 5,
    });
    // remove the employee doc the helper created so cust is a plain customer
    const { store } = env;
    store.cols.get(Collections.OPERATOR_EMPLOYEES)!.delete('cust');
    const out = await emp.inviteEmployee(env.deps, admin(), invite({ email: 'cust@x.test' }));
    expect(out.uid).toBe('cust');
    expect(env.store.peek<UserDoc>(Collections.USERS, 'cust')?.claimsVersion).toBe(6);
    expect(env.auth.claims.get('cust')?.cv).toBe(6);
  });
});

describe('updateEmployee', () => {
  beforeEach(() => {
    seedStaff(env.store, 'agent', Role.TICKET_AGENT, 'op1', { cv: 2 });
    seedStaff(env.store, 'mgr', Role.OPERATOR_MANAGER, 'op1');
  });

  it('role change bumps cv, resets overrides, sets claims and revokes tokens', async () => {
    await emp.updateEmployee(env.deps, admin(), { uid: 'agent', role: Role.PARCEL_AGENT } as never);
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')).toMatchObject({
      role: Role.PARCEL_AGENT,
      claimsVersion: 3,
      permissionGrants: [],
    });
    expect(env.store.peek<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, 'agent')?.role).toBe(
      Role.PARCEL_AGENT,
    );
    expect(env.auth.claims.get('agent')).toEqual({
      role: Role.PARCEL_AGENT,
      operatorId: 'op1',
      cv: 3,
    });
    expect(env.auth.revoked).toContain('agent');
    expect(env.store.audits()[0]).toMatchObject({
      before: { role: Role.TICKET_AGENT },
      after: { role: Role.PARCEL_AGENT },
    });
  });

  it('cannot promote to a platform role, change own role, or touch other tenants', async () => {
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, admin(), { uid: 'agent', role: 'PLATFORM_SUPPORT' } as never),
      ),
    ).toBe(AppErrorCode.ROLE_NOT_ASSIGNABLE);
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, admin(), {
          uid: 'admin1',
          role: Role.OPERATOR_MANAGER,
        } as never),
      ),
    ).toBe(AppErrorCode.ROLE_NOT_ASSIGNABLE);
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, admin('op2', 'other-admin'), {
          uid: 'agent',
          displayName: 'x',
        } as never),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, admin(), { targetOperatorId: 'op2', uid: 'agent' } as never),
      ),
    ).toBe(AppErrorCode.TENANT_MISMATCH);
  });

  it('a manager cannot manage anyone', async () => {
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, actor(Role.OPERATOR_MANAGER, 'op1', 'mgr'), {
          uid: 'agent',
          displayName: 'x',
        } as never),
      ),
    ).toBe(AppErrorCode.ROLE_NOT_ASSIGNABLE);
  });

  it('cannot demote the last active admin', async () => {
    env.store.cols.get(Collections.OPERATOR_EMPLOYEES)!.delete('admin2');
    expect(
      await codeOf(
        emp.updateEmployee(env.deps, platform(), {
          targetOperatorId: 'op1',
          uid: 'admin1',
          role: Role.OPERATOR_MANAGER,
        } as never),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
  });

  it('re-points the employee number key', async () => {
    await emp.updateEmployee(env.deps, admin(), { uid: 'agent', employeeNumber: 'N1' } as never);
    await emp.updateEmployee(env.deps, admin(), { uid: 'agent', employeeNumber: 'N2' } as never);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'employeeNo__op1__N1')).toBe(false);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'employeeNo__op1__N2')).toBe(true);
  });
});

describe('deactivate / reactivate', () => {
  beforeEach(() => seedStaff(env.store, 'agent', Role.TICKET_AGENT, 'op1', { cv: 2 }));

  it('deactivation sets status, bumps cv, disables auth, revokes tokens, audits with reason', async () => {
    await emp.deactivateEmployee(env.deps, admin(), { uid: 'agent', reason: 'left company' });
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')).toMatchObject({
      status: UserStatus.DEACTIVATED,
      claimsVersion: 3,
    });
    expect(
      env.store.peek<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, 'agent'),
    ).toMatchObject({
      status: UserStatus.DEACTIVATED,
      deactivatedBy: 'admin1',
      deactivationReason: 'left company',
    });
    expect(env.auth.revoked).toContain('agent');
    expect(env.store.audits()[0]).toMatchObject({
      action: 'operators.deactivateEmployee',
      reason: 'left company',
    });
    // no hard delete of the employee record
    expect(env.store.has(Collections.OPERATOR_EMPLOYEES, 'agent')).toBe(true);
  });

  it('is idempotent; cannot deactivate self or the last admin', async () => {
    await emp.deactivateEmployee(env.deps, admin(), { uid: 'agent', reason: 'left company' });
    await emp.deactivateEmployee(env.deps, admin(), { uid: 'agent', reason: 'left company' });
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')?.claimsVersion).toBe(3);
    expect(
      await codeOf(
        emp.deactivateEmployee(env.deps, admin(), { uid: 'admin1', reason: 'self please' }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    await emp.deactivateEmployee(env.deps, admin(), { uid: 'admin2', reason: 'remove second' });
    expect(
      await codeOf(
        emp.deactivateEmployee(env.deps, platform(), {
          targetOperatorId: 'op1',
          uid: 'admin1',
          reason: 'last one',
        }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
  });

  it('reactivation restores ACTIVE with a fresh cv and claims', async () => {
    await emp.deactivateEmployee(env.deps, admin(), { uid: 'agent', reason: 'left company' });
    await emp.reactivateEmployee(env.deps, admin(), { uid: 'agent', reason: 'rehired' });
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')).toMatchObject({
      status: 'ACTIVE',
      claimsVersion: 4,
    });
    expect(env.auth.claims.get('agent')).toEqual({
      role: Role.TICKET_AGENT,
      operatorId: 'op1',
      cv: 4,
    });
    expect(env.auth.users.get('agent')?.disabled ?? false).toBe(false);
  });

  it('cross-tenant deactivation is NOT_FOUND', async () => {
    expect(
      await codeOf(
        emp.deactivateEmployee(env.deps, admin('op2', 'other-admin'), {
          uid: 'agent',
          reason: 'sneaky',
        }),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')?.status).toBe('ACTIVE');
  });
});

describe('setPermissionOverrides', () => {
  beforeEach(() => seedStaff(env.store, 'agent', Role.TICKET_AGENT, 'op1'));

  it('grants and revokes within the actor own permissions; returns effective permissions', async () => {
    const out = await emp.setPermissionOverrides(env.deps, admin(), {
      uid: 'agent',
      grants: [Permission.SEAT_BLOCK],
      revokes: [Permission.TICKET_REPRINT],
      reason: 'covering shift',
    } as never);
    expect(out.effectivePermissions).toContain(Permission.SEAT_BLOCK);
    expect(out.effectivePermissions).not.toContain(Permission.TICKET_REPRINT);
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')?.permissionGrants).toEqual([
      Permission.SEAT_BLOCK,
    ]);
    expect(env.store.audits()[0]).toMatchObject({
      reason: 'covering shift',
      after: { grants: [Permission.SEAT_BLOCK] },
    });
  });

  it('cannot grant what the actor lacks, platform-only permissions are stripped, no self-edits', async () => {
    expect(
      await codeOf(
        emp.setPermissionOverrides(env.deps, admin(), {
          uid: 'agent',
          grants: [Permission.BOARDING_SCAN, Permission.SETTLEMENT_MANAGE],
          revokes: [],
          reason: 'try it',
        } as never),
      ),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
    const out = await emp.setPermissionOverrides(env.deps, platform(), {
      targetOperatorId: 'op1',
      uid: 'agent',
      grants: [Permission.CITY_MANAGE],
      revokes: [],
      reason: 'try it',
    } as never);
    expect(out.effectivePermissions).not.toContain(Permission.CITY_MANAGE);
    expect(env.store.peek<UserDoc>(Collections.USERS, 'agent')?.permissionGrants).toEqual([]);
    expect(
      await codeOf(
        emp.setPermissionOverrides(env.deps, admin(), {
          uid: 'admin1',
          grants: [],
          revokes: [],
          reason: 'self edit',
        } as never),
      ),
    ).toBe(AppErrorCode.PERMISSION_DENIED);
  });
});
