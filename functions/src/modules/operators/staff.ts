/** Builders and Auth side-effects shared by operator onboarding and employee management. */
import type { UserStatus } from '@bus-it/shared';
import {
  OperatorStatus,
  type OperatorEmployeeDoc,
  type OperatorSettings,
  type Role,
  type UserDoc,
} from '@bus-it/shared';
import type { Instant } from '../../lib/store.js';
import type { Deps } from '../../lib/service-kit.js';
import { claimsFor } from './role-rules.js';

export interface StaffUserParams {
  uid: string;
  role: Role;
  operatorId: string | null;
  status: UserStatus;
  displayName: string;
  phoneE164: string | null;
  email: string | null;
  claimsVersion: number;
  actorUid: string;
  now: Instant;
}

/** Builds users/{uid}, preserving creation metadata of an existing (customer) record. */
export function staffUserDoc(existing: UserDoc | null, p: StaffUserParams): UserDoc {
  return {
    uid: p.uid,
    role: p.role,
    operatorId: p.operatorId,
    status: p.status,
    displayName: p.displayName,
    phoneE164: p.phoneE164 ?? existing?.phoneE164 ?? null,
    email: p.email ?? existing?.email ?? null,
    claimsVersion: p.claimsVersion,
    permissionGrants: [],
    permissionRevokes: [],
    mfaEnrolled: existing?.mfaEnrolled ?? false,
    lastSeenAt: existing?.lastSeenAt ?? null,
    schemaVersion: 1,
    createdAt: existing?.createdAt ?? p.now,
    createdBy: existing?.createdBy ?? p.actorUid,
    updatedAt: p.now,
    updatedBy: p.actorUid,
  };
}

export function employeeDoc(
  p: StaffUserParams & { employeeNumber: string | null; homeStationId: string | null },
  existing: OperatorEmployeeDoc | null = null,
): OperatorEmployeeDoc {
  return {
    uid: p.uid,
    operatorId: p.operatorId as string,
    role: p.role,
    displayName: p.displayName,
    employeeNumber: p.employeeNumber,
    phoneE164: p.phoneE164,
    email: p.email,
    homeStationId: p.homeStationId,
    status: p.status,
    deactivatedAt: null,
    deactivatedBy: null,
    deactivationReason: null,
    schemaVersion: 1,
    createdAt: existing?.createdAt ?? p.now,
    createdBy: existing?.createdBy ?? p.actorUid,
    updatedAt: p.now,
    updatedBy: p.actorUid,
  };
}

export const DEFAULT_OPERATOR_SETTINGS: OperatorSettings = {
  bookingOpenDaysAhead: 60,
  onlineBookingCloseMinutes: 30,
  counterBookingCloseMinutes: 5,
  supportPhoneE164: null,
};

export const isActive = (status: OperatorStatus): boolean => status === OperatorStatus.ACTIVE;

export interface ClaimsUpdate {
  uid: string;
  role: Role;
  operatorId: string | null;
  cv: number;
  /** Also disable the Auth account (deactivation) or re-enable it (reactivation). */
  disabled?: boolean;
}

/**
 * Applies the post-commit Auth side effects: set claims (cv matches users.claimsVersion),
 * revoke refresh tokens. If this fails the user doc is already ahead of the token, so the
 * account fails closed (STALE_CLAIMS) until the call is retried (all callers are NATURAL).
 */
export async function applyAuthUpdates(
  deps: Deps,
  updates: readonly ClaimsUpdate[],
  opts: { setClaims: boolean },
): Promise<void> {
  for (const u of updates) {
    if (u.disabled === false) await deps.authAdmin.setDisabled(u.uid, false);
    if (opts.setClaims)
      await deps.authAdmin.setClaims(u.uid, claimsFor(u.role, u.operatorId, u.cv));
    await deps.authAdmin.revokeRefreshTokens(u.uid);
    if (u.disabled === true) await deps.authAdmin.setDisabled(u.uid, true);
  }
}
