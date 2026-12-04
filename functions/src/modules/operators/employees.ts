/**
 * Employee management (module operators): invite, role change, activate/deactivate,
 * permission overrides. Every role/status change bumps users.claimsVersion in the same
 * transaction and then updates Auth claims + revokes refresh tokens (docs/adr/0005).
 */
import {
  AppErrorCode,
  assertTransition,
  Collections,
  resolvePermissions,
  Role,
  UniqueKeyKind,
  USER_TRANSITIONS,
  UserStatus,
  type InviteEmployeeInput,
  type OperatorEmployeeDoc,
  type Permission,
  type SetPermissionOverridesInput,
  type StationDoc,
  type UpdateEmployeeInput,
  type UserDoc,
} from '@bus-it/shared';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import {
  assertOperatorActive,
  assertUniquesFree,
  audit,
  createUniques,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  releaseUniques,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import type { Tx } from '../../lib/store.js';
import {
  assertCanManageRole,
  assertGrantable,
  assertCanAssignRole,
  sanitiseGrants,
} from './role-rules.js';
import { applyAuthUpdates, employeeDoc, staffUserDoc } from './staff.js';

const PHONE_SIGN_IN = new Set<string>([Role.DRIVER, Role.CONDUCTOR]);

export const employeeNumberUnique = (
  operatorId: string,
  uid: string,
  employeeNumber: string,
): UniqueSpec => ({
  kind: UniqueKeyKind.EMPLOYEE_NUMBER,
  scope: operatorId,
  value: employeeNumber,
  ownerCollection: Collections.OPERATOR_EMPLOYEES,
  ownerId: uid,
  operatorId,
  conflict: AppErrorCode.DUPLICATE_CODE,
  label: 'Employee number',
});

/** Home station must be a shared station or one of this operator's, and active. */
async function assertHomeStation(tx: Tx, operatorId: string, stationId: string): Promise<void> {
  const st = await tx.get<StationDoc>(Collections.STATIONS, stationId);
  if (!st || st.status !== 'ACTIVE' || (st.operatorId !== null && st.operatorId !== operatorId)) {
    throw notFound('Station');
  }
}

const invalid = (message: string, meta?: Record<string, unknown>): AppError =>
  new AppError(AppErrorCode.INVALID_STATE_TRANSITION, message, meta);

/** True if at least one other ACTIVE operator admin exists for the operator. */
async function hasOtherActiveAdmin(tx: Tx, operatorId: string, uid: string): Promise<boolean> {
  const admins = await tx.query<OperatorEmployeeDoc>(
    Collections.OPERATOR_EMPLOYEES,
    [
      { field: 'operatorId', op: '==', value: operatorId },
      { field: 'role', op: '==', value: Role.OPERATOR_ADMIN },
      { field: 'status', op: '==', value: UserStatus.ACTIVE },
    ],
    3,
  );
  return admins.some((a) => a.uid !== uid);
}

// ---------------------------------------------------------------- invite

export async function inviteEmployee(
  deps: Deps,
  ctx: ServiceCtx,
  input: InviteEmployeeInput,
): Promise<{ id: string; uid: string; passwordSetupLink: string | null }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  assertCanAssignRole(actor.role, input.role);

  const byPhone = PHONE_SIGN_IN.has(input.role);
  const identifier = byPhone ? input.phoneE164 : input.email;
  if (!identifier) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Sign-in identifier required');
  }
  const signIn: string = identifier;
  const idem = {
    uid: actor.uid,
    scope: `operators-inviteEmployee:${scope.operatorId}`,
    key: input.idempotencyKey,
    request: input,
  };
  // A completed earlier run already created the Auth user and claims; skip the pre-checks.
  const replay = await deps.store.findCompleted<{ uid: string; cv: number }>(idem);
  const committed = replay ?? (await createEmployee());

  async function createEmployee(): Promise<{ uid: string; cv: number }> {
    const existingAuth = byPhone
      ? await deps.authAdmin.getUserByPhone(signIn)
      : await deps.authAdmin.getUserByEmail(signIn);
    if (existingAuth?.roleClaim && existingAuth.roleClaim !== Role.CUSTOMER) {
      throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a staff role');
    }
    const uid =
      existingAuth?.uid ??
      (
        await deps.authAdmin.createUser({
          displayName: input.displayName,
          ...(byPhone ? { phoneE164: signIn } : { email: signIn }),
        })
      ).uid;

    return deps.store.runTransaction(
      async (tx) => {
        const now = nowOf(deps);
        const operator = await loadOperator(tx, scope.operatorId);
        assertOperatorActive(operator);
        const user = await tx.get<UserDoc>(Collections.USERS, uid);
        const employee = await tx.get<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, uid);
        if (employee || (user && user.role !== Role.CUSTOMER)) {
          throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a staff role');
        }
        const uniques = input.employeeNumber
          ? [employeeNumberUnique(scope.operatorId, uid, input.employeeNumber)]
          : [];
        await assertUniquesFree(tx, uniques);
        if (input.homeStationId) await assertHomeStation(tx, scope.operatorId, input.homeStationId);

        const cv = (user?.claimsVersion ?? 0) + 1;
        const base = {
          uid,
          role: input.role as Role,
          operatorId: scope.operatorId,
          status: UserStatus.ACTIVE,
          displayName: input.displayName,
          phoneE164: input.phoneE164 ?? null,
          email: input.email ?? null,
          claimsVersion: cv,
          actorUid: actor.uid,
          now,
        };
        tx.set(
          Collections.USERS,
          uid,
          staffUserDoc(user, base) as unknown as Record<string, unknown>,
        );
        tx.create(
          Collections.OPERATOR_EMPLOYEES,
          uid,
          employeeDoc({
            ...base,
            employeeNumber: input.employeeNumber ?? null,
            homeStationId: input.homeStationId ?? null,
          }) as unknown as Record<string, unknown>,
        );
        createUniques(tx, now, uniques);
        audit(tx, ctx, {
          action: 'operators.inviteEmployee',
          resourceType: 'employee',
          resourceId: uid,
          operatorId: scope.operatorId,
          crossTenant: scope.crossTenant,
          after: { role: input.role, displayName: input.displayName, status: UserStatus.ACTIVE },
        });
        return { uid, cv };
      },
      { idempotency: idem },
    );
  }

  await applyAuthUpdates(
    deps,
    [
      {
        uid: committed.uid,
        role: input.role as Role,
        operatorId: scope.operatorId,
        cv: committed.cv,
      },
    ],
    { setClaims: true },
  );
  return {
    id: committed.uid,
    uid: committed.uid,
    passwordSetupLink:
      !byPhone && input.email ? await deps.authAdmin.passwordSetupLink(input.email) : null,
  };
}

// ---------------------------------------------------------------- load helper

async function loadEmployee(
  tx: Tx,
  operatorId: string,
  uid: string,
): Promise<{ employee: OperatorEmployeeDoc; user: UserDoc }> {
  const employee = await getTenantDoc<OperatorEmployeeDoc>(
    tx,
    Collections.OPERATOR_EMPLOYEES,
    uid,
    operatorId,
    'Employee',
  );
  const user = await tx.get<UserDoc>(Collections.USERS, uid);
  if (!user) throw notFound('Employee');
  return { employee, user };
}

// ---------------------------------------------------------------- update (role etc.)

export async function updateEmployee(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateEmployeeInput,
): Promise<{ id: string; status: UserStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const { out, claims } = await deps.store.runTransaction(async (tx) => {
    let claims: { role: Role; cv: number } | null = null;
    const now = nowOf(deps);
    const { employee, user } = await loadEmployee(tx, scope.operatorId, input.uid);
    assertCanManageRole(actor.role, employee.role);

    const roleChanged = input.role !== undefined && input.role !== employee.role;
    if (roleChanged) {
      assertCanAssignRole(actor.role, input.role as Role);
      if (actor.uid === input.uid) {
        throw new AppError(AppErrorCode.ROLE_NOT_ASSIGNABLE, 'You cannot change your own role');
      }
      if (
        employee.role === Role.OPERATOR_ADMIN &&
        employee.status === UserStatus.ACTIVE &&
        !(await hasOtherActiveAdmin(tx, scope.operatorId, employee.uid))
      ) {
        throw invalid('Cannot demote the last operator admin');
      }
    }
    const newNumber =
      input.employeeNumber === undefined ? employee.employeeNumber : input.employeeNumber;
    const numberChanged = newNumber !== employee.employeeNumber;
    const newKey =
      numberChanged && newNumber
        ? employeeNumberUnique(scope.operatorId, employee.uid, newNumber)
        : null;
    if (newKey) await assertUniquesFree(tx, [newKey], employee.uid);
    if (input.homeStationId) await assertHomeStation(tx, scope.operatorId, input.homeStationId);

    const role = (roleChanged ? input.role : employee.role) as Role;
    const empPatch: Record<string, unknown> = {
      updatedAt: now,
      updatedBy: actor.uid,
      role,
      displayName: input.displayName ?? employee.displayName,
      employeeNumber: newNumber,
      homeStationId:
        input.homeStationId === undefined ? employee.homeStationId : input.homeStationId,
    };
    tx.update(Collections.OPERATOR_EMPLOYEES, employee.uid, empPatch);

    const userPatch: Record<string, unknown> = {
      updatedAt: now,
      updatedBy: actor.uid,
      displayName: input.displayName ?? user.displayName,
    };
    if (roleChanged) {
      userPatch.role = role;
      userPatch.claimsVersion = user.claimsVersion + 1;
      // Overrides granted for the old role must not carry over to the new one.
      userPatch.permissionGrants = [];
      userPatch.permissionRevokes = [];
      if (user.status === UserStatus.ACTIVE) claims = { role, cv: user.claimsVersion + 1 };
    }
    tx.update(Collections.USERS, employee.uid, userPatch);

    if (numberChanged) {
      if (employee.employeeNumber) {
        releaseUniques(tx, [
          employeeNumberUnique(scope.operatorId, employee.uid, employee.employeeNumber),
        ]);
      }
      if (newKey) createUniques(tx, now, [newKey]);
    }
    audit(tx, ctx, {
      action: 'operators.updateEmployee',
      resourceType: 'employee',
      resourceId: employee.uid,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: {
        role: employee.role,
        displayName: employee.displayName,
        employeeNumber: employee.employeeNumber,
        homeStationId: employee.homeStationId,
      },
      after: {
        role,
        displayName: empPatch.displayName,
        employeeNumber: newNumber,
        homeStationId: empPatch.homeStationId,
      },
    });
    return { out: { id: employee.uid, status: employee.status }, claims };
  });

  if (claims) {
    await applyAuthUpdates(
      deps,
      [{ uid: input.uid, role: claims.role, operatorId: scope.operatorId, cv: claims.cv }],
      { setClaims: true },
    );
  }
  return out;
}

// ---------------------------------------------------------------- deactivate / reactivate

export async function deactivateEmployee(
  deps: Deps,
  ctx: ServiceCtx,
  input: { targetOperatorId?: string | undefined; uid: string; reason: string },
): Promise<{ id: string; status: UserStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  if (actor.uid === input.uid) throw invalid('You cannot deactivate yourself');
  const { out, after } = await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const { employee, user } = await loadEmployee(tx, scope.operatorId, input.uid);
    assertCanManageRole(actor.role, employee.role);
    if (employee.status === UserStatus.DEACTIVATED) {
      return { out: { id: employee.uid, status: employee.status }, after: null };
    }
    assertTransition('user', USER_TRANSITIONS, employee.status, UserStatus.DEACTIVATED);
    if (
      employee.role === Role.OPERATOR_ADMIN &&
      employee.status === UserStatus.ACTIVE &&
      !(await hasOtherActiveAdmin(tx, scope.operatorId, employee.uid))
    ) {
      throw invalid('Cannot deactivate the last operator admin');
    }
    const cv = user.claimsVersion + 1;
    tx.update(Collections.OPERATOR_EMPLOYEES, employee.uid, {
      status: UserStatus.DEACTIVATED,
      deactivatedAt: now,
      deactivatedBy: actor.uid,
      deactivationReason: input.reason,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    tx.update(Collections.USERS, employee.uid, {
      status: UserStatus.DEACTIVATED,
      claimsVersion: cv,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'operators.deactivateEmployee',
      resourceType: 'employee',
      resourceId: employee.uid,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: employee.status },
      after: { status: UserStatus.DEACTIVATED },
      reason: input.reason,
    });
    return {
      out: { id: employee.uid, status: UserStatus.DEACTIVATED as UserStatus },
      after: { role: employee.role, cv },
    };
  });

  if (after) {
    // Disable + revoke: effective on the very next call (users.status is checked per call too).
    await applyAuthUpdates(
      deps,
      [
        {
          uid: input.uid,
          role: after.role,
          operatorId: scope.operatorId,
          cv: after.cv,
          disabled: true,
        },
      ],
      { setClaims: false },
    );
  }
  return out;
}

export async function reactivateEmployee(
  deps: Deps,
  ctx: ServiceCtx,
  input: { targetOperatorId?: string | undefined; uid: string; reason: string },
): Promise<{ id: string; status: UserStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const { out, applied } = await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const operator = await loadOperator(tx, scope.operatorId);
    assertOperatorActive(operator);
    const { employee, user } = await loadEmployee(tx, scope.operatorId, input.uid);
    assertCanManageRole(actor.role, employee.role);
    if (employee.status === UserStatus.ACTIVE) {
      return { out: { id: employee.uid, status: employee.status }, applied: null };
    }
    assertTransition('user', USER_TRANSITIONS, employee.status, UserStatus.ACTIVE);
    const cv = user.claimsVersion + 1;
    tx.update(Collections.OPERATOR_EMPLOYEES, employee.uid, {
      status: UserStatus.ACTIVE,
      deactivatedAt: null,
      deactivatedBy: null,
      deactivationReason: null,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    tx.update(Collections.USERS, employee.uid, {
      status: UserStatus.ACTIVE,
      claimsVersion: cv,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'operators.reactivateEmployee',
      resourceType: 'employee',
      resourceId: employee.uid,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: employee.status },
      after: { status: UserStatus.ACTIVE },
      reason: input.reason,
    });
    return {
      out: { id: employee.uid, status: UserStatus.ACTIVE as UserStatus },
      applied: { role: employee.role, cv },
    };
  });

  if (applied) {
    await applyAuthUpdates(
      deps,
      [
        {
          uid: input.uid,
          role: applied.role,
          operatorId: scope.operatorId,
          cv: applied.cv,
          disabled: false,
        },
      ],
      { setClaims: true },
    );
  }
  return out;
}

// ---------------------------------------------------------------- permission overrides

export async function setPermissionOverrides(
  deps: Deps,
  ctx: ServiceCtx,
  input: SetPermissionOverridesInput,
): Promise<{ id: string; effectivePermissions: Permission[] }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  if (actor.uid === input.uid) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'You cannot change your own permissions');
  }
  const grants = sanitiseGrants(input.grants);
  const revokes = [...new Set(input.revokes)];
  assertGrantable(actor.permissions, grants);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const { employee, user } = await loadEmployee(tx, scope.operatorId, input.uid);
    assertCanManageRole(actor.role, employee.role);
    tx.update(Collections.USERS, employee.uid, {
      permissionGrants: grants,
      permissionRevokes: revokes,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'operators.setPermissionOverrides',
      resourceType: 'employee',
      resourceId: employee.uid,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { grants: user.permissionGrants, revokes: user.permissionRevokes },
      after: { grants, revokes },
      reason: input.reason,
    });
    return {
      id: employee.uid,
      effectivePermissions: [...resolvePermissions(employee.role, { grants, revokes })].sort(),
    };
  });
}
