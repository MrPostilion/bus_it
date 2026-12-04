/**
 * Resolves the caller's identity, role, tenant and permissions (pure; no Firebase calls).
 *
 * Tenancy rule (docs/adr/0005): the tenant comes from token claims, never from payloads.
 * Platform roles may target a tenant via `targetOperatorId`; that is flagged crossTenant
 * and audited. Operator roles passing any other operatorId get TENANT_MISMATCH.
 */
import type { Permission } from '@bus-it/shared';
import {
  AppErrorCode,
  isOperatorRole,
  isPlatformRole,
  requiresMfa,
  resolvePermissions,
  Role,
  ROLE_VALUES,
  UserStatus,
  type UserDoc,
} from '@bus-it/shared';
import { AppError } from './errors.js';

export interface AuthContext {
  uid: string;
  role: Role;
  /** Tenant from claims; null for platform roles and customers. */
  operatorId: string | null;
  permissions: ReadonlySet<Permission>;
  isPlatform: boolean;
  mfaVerified: boolean;
  /** Verified phone from the ID token (phone-auth users), else null. */
  verifiedPhone: string | null;
}

/** Subset of a decoded ID token that we rely on. */
export interface TokenLike {
  role?: unknown;
  operatorId?: unknown;
  cv?: unknown;
  phone_number?: unknown;
  firebase?: { sign_in_second_factor?: unknown } & Record<string, unknown>;
}

export type UserRecordLike = Pick<
  UserDoc,
  'role' | 'operatorId' | 'status' | 'claimsVersion' | 'permissionGrants' | 'permissionRevokes'
>;

export interface BuildAuthOptions {
  requireStaffMfa: boolean;
}

/** True when the token claims a staff role, i.e. users/{uid} must be loaded and checked. */
export function needsUserRecord(token: TokenLike): boolean {
  return typeof token.role === 'string' && token.role !== Role.CUSTOMER;
}

export function buildAuthContext(
  uid: string,
  token: TokenLike,
  user: UserRecordLike | null,
  opts: BuildAuthOptions,
): AuthContext {
  const verifiedPhone = typeof token.phone_number === 'string' ? token.phone_number : null;
  const mfaVerified = typeof token.firebase?.sign_in_second_factor === 'string';

  // No role claim = customer (claims are only ever set by backend functions).
  if (token.role === undefined || token.role === Role.CUSTOMER) {
    return {
      uid,
      role: Role.CUSTOMER,
      operatorId: null,
      permissions: resolvePermissions(Role.CUSTOMER),
      isPlatform: false,
      mfaVerified,
      verifiedPhone,
    };
  }

  if (typeof token.role !== 'string' || !(ROLE_VALUES as readonly string[]).includes(token.role)) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Unknown role');
  }
  const role = token.role as Role;
  const operatorId = typeof token.operatorId === 'string' ? token.operatorId : null;

  if (isOperatorRole(role) && !operatorId) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Operator role without operator');
  }
  if (isPlatformRole(role) && operatorId) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Platform role must not carry an operator');
  }
  if (!user) throw new AppError(AppErrorCode.ACCOUNT_INACTIVE, 'User record not found');
  if (user.status !== UserStatus.ACTIVE) {
    throw new AppError(AppErrorCode.ACCOUNT_INACTIVE, 'Account is not active');
  }
  if (
    token.cv !== user.claimsVersion ||
    user.role !== role ||
    (user.operatorId ?? null) !== operatorId
  ) {
    throw new AppError(AppErrorCode.STALE_CLAIMS, 'Session out of date; refresh your sign-in');
  }
  if (opts.requireStaffMfa && requiresMfa(role) && !mfaVerified) {
    throw new AppError(AppErrorCode.MFA_REQUIRED, 'Second factor required for this role');
  }

  return {
    uid,
    role,
    operatorId,
    permissions: resolvePermissions(role, {
      grants: user.permissionGrants,
      revokes: user.permissionRevokes,
    }),
    isPlatform: isPlatformRole(role),
    mfaVerified,
    verifiedPhone,
  };
}

export function hasAnyPermission(ctx: AuthContext, required: readonly Permission[]): boolean {
  return required.some((p) => ctx.permissions.has(p));
}

export function requirePermission(ctx: AuthContext, ...required: Permission[]): void {
  if (!hasAnyPermission(ctx, required)) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Missing permission', { required });
  }
}

export interface TenantScope {
  /** Operator the operation acts on; null = platform-level (no tenant). */
  operatorId: string | null;
  crossTenant: boolean;
}

/** Resolves which tenant an operation targets. Call before touching tenant data. */
export function resolveTenant(ctx: AuthContext, targetOperatorId?: string | null): TenantScope {
  if (ctx.isPlatform) {
    return targetOperatorId
      ? { operatorId: targetOperatorId, crossTenant: true }
      : { operatorId: null, crossTenant: false };
  }
  if (targetOperatorId && targetOperatorId !== ctx.operatorId) {
    throw new AppError(AppErrorCode.TENANT_MISMATCH, 'Not permitted for this operator');
  }
  return { operatorId: ctx.operatorId, crossTenant: false };
}

/** Like resolveTenant but an operator id is mandatory (operator-scoped operations). */
export function requireTenant(
  ctx: AuthContext,
  targetOperatorId?: string | null,
): TenantScope & { operatorId: string } {
  const scope = resolveTenant(ctx, targetOperatorId);
  if (!scope.operatorId) {
    throw new AppError(
      AppErrorCode.VALIDATION_FAILED,
      'targetOperatorId is required for platform users',
      undefined,
      {
        targetOperatorId: ['Required'],
      },
    );
  }
  return { operatorId: scope.operatorId, crossTenant: scope.crossTenant };
}

/**
 * After loading a tenant-owned document, assert the caller may touch it. Return NOT_FOUND
 * (not PERMISSION_DENIED) for other tenants' data to avoid confirming existence.
 */
export function assertCanAccessTenant(
  ctx: AuthContext,
  resourceOperatorId: string,
): { crossTenant: boolean } {
  if (ctx.isPlatform) return { crossTenant: true };
  if (ctx.operatorId !== resourceOperatorId) {
    throw new AppError(AppErrorCode.NOT_FOUND, 'Not found');
  }
  return { crossTenant: false };
}
