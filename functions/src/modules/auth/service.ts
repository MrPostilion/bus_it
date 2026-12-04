/**
 * Auth module service: own profile and platform-user lifecycle. Employees of operators are
 * managed by module operators; platform staff (PLATFORM_SUPER_ADMIN / PLATFORM_SUPPORT) here.
 * The first super admin is created by functions/scripts/bootstrap-super-admin.mjs.
 */
import {
  AppErrorCode,
  assertTransition,
  Collections,
  requiresMfa,
  Role,
  USER_TRANSITIONS,
  UserStatus,
  type CreatePlatformUserInput,
  type GetMyProfileOutput,
  type OperatorDoc,
  type UpdateMyProfileInput,
  type UserDoc,
} from '@bus-it/shared';
import { AppError } from '../../lib/errors.js';
import { audit, nowOf, notFound, type Deps, type ServiceCtx } from '../../lib/service-kit.js';
import { claimsFor } from '../operators/role-rules.js';

export interface TokenIdentity {
  phoneE164: string | null;
  email: string | null;
  name: string | null;
}

async function buildProfile(
  deps: Deps,
  ctx: ServiceCtx,
  user: UserDoc,
): Promise<GetMyProfileOutput> {
  const { actor } = ctx;
  const operator = actor.operatorId
    ? await deps.store.get<OperatorDoc>(Collections.OPERATORS, actor.operatorId)
    : null;
  return {
    uid: user.uid,
    role: actor.role,
    operatorId: actor.operatorId,
    operatorName: operator?.name ?? null,
    status: user.status,
    displayName: user.displayName,
    phoneE164: user.phoneE164,
    email: user.email,
    permissions: [...actor.permissions].sort(),
    mfaEnrolled: user.mfaEnrolled || actor.mfaVerified,
    mfaRequired: requiresMfa(actor.role),
  };
}

/** Returns the caller's profile; lazily creates users/{uid} for first-time customers. */
export async function getMyProfile(
  deps: Deps,
  ctx: ServiceCtx,
  identity: TokenIdentity,
): Promise<GetMyProfileOutput> {
  const { actor } = ctx;
  let user = await deps.store.get<UserDoc>(Collections.USERS, actor.uid);
  if (!user) {
    if (actor.role !== Role.CUSTOMER) throw notFound('User');
    user = await deps.store.runTransaction(async (tx) => {
      const existing = await tx.get<UserDoc>(Collections.USERS, actor.uid);
      if (existing) return existing;
      const now = nowOf(deps);
      const doc: UserDoc = {
        uid: actor.uid,
        role: Role.CUSTOMER,
        operatorId: null,
        status: UserStatus.ACTIVE,
        displayName: identity.name ?? '',
        phoneE164: actor.verifiedPhone ?? identity.phoneE164,
        email: identity.email,
        claimsVersion: 0,
        permissionGrants: [],
        permissionRevokes: [],
        mfaEnrolled: false,
        lastSeenAt: null,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };
      tx.create(Collections.USERS, actor.uid, doc as unknown as Record<string, unknown>);
      return doc;
    });
  }
  return buildProfile(deps, ctx, user);
}

export async function updateMyProfile(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateMyProfileInput,
  identity: TokenIdentity,
): Promise<GetMyProfileOutput> {
  const { actor } = ctx;
  await getMyProfile(deps, ctx, identity); // ensures the doc exists for customers
  const patch: Record<string, unknown> = {};
  if (input.displayName !== undefined) patch.displayName = input.displayName;
  if (input.email !== undefined) patch.email = input.email;
  if (Object.keys(patch).length > 0) {
    await deps.store.runTransaction(async (tx) => {
      const now = nowOf(deps);
      const user = await tx.get<UserDoc>(Collections.USERS, actor.uid);
      if (!user) throw notFound('User');
      const employee =
        actor.operatorId && input.displayName !== undefined
          ? await tx.get(Collections.OPERATOR_EMPLOYEES, actor.uid)
          : null;
      tx.update(Collections.USERS, actor.uid, { ...patch, updatedAt: now, updatedBy: actor.uid });
      if (employee) {
        tx.update(Collections.OPERATOR_EMPLOYEES, actor.uid, {
          displayName: input.displayName,
          updatedAt: now,
          updatedBy: actor.uid,
        });
      }
    });
  }
  const user = await deps.store.get<UserDoc>(Collections.USERS, actor.uid);
  if (!user) throw notFound('User');
  return buildProfile(deps, ctx, user);
}

function assertSuperAdmin(ctx: ServiceCtx): void {
  if (ctx.actor.role !== Role.PLATFORM_SUPER_ADMIN) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Only a platform super admin may do this');
  }
}

/** Creates a platform user (super admin only) and returns a password-setup link. */
export async function createPlatformUser(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreatePlatformUserInput,
): Promise<{ id: string; passwordSetupLink: string | null }> {
  assertSuperAdmin(ctx);
  const { actor } = ctx;

  const existing = await deps.authAdmin.getUserByEmail(input.email);
  if (existing?.roleClaim && existing.roleClaim !== Role.CUSTOMER) {
    throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a role');
  }
  const uid =
    existing?.uid ??
    (
      await deps.authAdmin.createUser({
        email: input.email,
        displayName: input.displayName,
        ...(input.phoneE164 ? { phoneE164: input.phoneE164 } : {}),
      })
    ).uid;

  const cv = await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const user = await tx.get<UserDoc>(Collections.USERS, uid);
    if (user && user.role !== Role.CUSTOMER) {
      throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a role');
    }
    const claimsVersion = (user?.claimsVersion ?? 0) + 1;
    const doc: UserDoc = {
      uid,
      role: input.role,
      operatorId: null,
      status: UserStatus.ACTIVE,
      displayName: input.displayName,
      phoneE164: input.phoneE164 ?? user?.phoneE164 ?? null,
      email: input.email,
      claimsVersion,
      permissionGrants: [],
      permissionRevokes: [],
      mfaEnrolled: false,
      lastSeenAt: user?.lastSeenAt ?? null,
      schemaVersion: 1,
      createdAt: user?.createdAt ?? now,
      createdBy: user?.createdBy ?? actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.set(Collections.USERS, uid, doc as unknown as Record<string, unknown>);
    audit(tx, ctx, {
      action: 'auth.createPlatformUser',
      resourceType: 'user',
      resourceId: uid,
      operatorId: null,
      after: { role: input.role, displayName: input.displayName, status: UserStatus.ACTIVE },
    });
    return claimsVersion;
  });

  await deps.authAdmin.setClaims(uid, claimsFor(input.role, null, cv));
  await deps.authAdmin.revokeRefreshTokens(uid);
  return { id: uid, passwordSetupLink: await deps.authAdmin.passwordSetupLink(input.email) };
}

/** Deactivates a platform user. Not self; never the last active super admin. */
export async function deactivatePlatformUser(
  deps: Deps,
  ctx: ServiceCtx,
  input: { uid: string; reason: string },
): Promise<{ id: string }> {
  assertSuperAdmin(ctx);
  const { actor } = ctx;
  if (actor.uid === input.uid) {
    throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, 'You cannot deactivate yourself');
  }
  const changed = await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const user = await tx.get<UserDoc>(Collections.USERS, input.uid);
    if (!user || (user.role !== Role.PLATFORM_SUPER_ADMIN && user.role !== Role.PLATFORM_SUPPORT)) {
      throw notFound('Platform user');
    }
    if (user.status === UserStatus.DEACTIVATED) return false;
    assertTransition('user', USER_TRANSITIONS, user.status, UserStatus.DEACTIVATED);
    if (user.role === Role.PLATFORM_SUPER_ADMIN) {
      const others = await tx.query<UserDoc>(
        Collections.USERS,
        [
          { field: 'role', op: '==', value: Role.PLATFORM_SUPER_ADMIN },
          { field: 'status', op: '==', value: UserStatus.ACTIVE },
        ],
        3,
      );
      if (!others.some((u) => u.uid !== user.uid)) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          'Cannot deactivate the last super admin',
        );
      }
    }
    tx.update(Collections.USERS, user.uid, {
      status: UserStatus.DEACTIVATED,
      claimsVersion: user.claimsVersion + 1,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'auth.deactivatePlatformUser',
      resourceType: 'user',
      resourceId: user.uid,
      operatorId: null,
      before: { status: user.status },
      after: { status: UserStatus.DEACTIVATED },
      reason: input.reason,
    });
    return true;
  });
  if (changed) {
    await deps.authAdmin.setDisabled(input.uid, true);
    await deps.authAdmin.revokeRefreshTokens(input.uid);
  }
  return { id: input.uid };
}
