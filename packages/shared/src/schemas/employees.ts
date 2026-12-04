/** Week 1 — employees and claims (module: operators). */
import { z } from 'zod';
import { USER_STATUS_VALUES } from '../enums.js';
import {
  docId,
  email,
  idResult,
  nonEmptyText,
  permission,
  phoneE164,
  reason,
  targetOperatorId,
} from './common.js';

/** Roles an operator employee can hold (platform roles are created via auth-createPlatformUser). */
export const EMPLOYEE_ROLE_VALUES = [
  'OPERATOR_ADMIN',
  'OPERATOR_MANAGER',
  'TICKET_AGENT',
  'PARCEL_AGENT',
  'DRIVER',
  'CONDUCTOR',
] as const;
export const employeeRole = z.enum(EMPLOYEE_ROLE_VALUES);
export type EmployeeRole = z.infer<typeof employeeRole>;

const PHONE_SIGN_IN_ROLES: readonly EmployeeRole[] = ['DRIVER', 'CONDUCTOR'];

/**
 * operators-inviteEmployee. Office roles sign in with email+password (+TOTP for admin/manager);
 * crew roles sign in with phone OTP, so phoneE164 is required for DRIVER/CONDUCTOR and email for others.
 * Creates the Firebase Auth user (or attaches an existing one with no role), users/{uid},
 * operatorEmployees/{uid}, and sets custom claims {role, operatorId, cv}.
 */
export const inviteEmployeeInput = z
  .strictObject({
    targetOperatorId,
    role: employeeRole,
    displayName: nonEmptyText(100),
    email: email.optional(),
    phoneE164: phoneE164.optional(),
    employeeNumber: z.string().trim().min(1).max(32).optional(),
    homeStationId: docId.optional(),
    idempotencyKey: z.uuid(),
  })
  .superRefine((v, ctx) => {
    if (PHONE_SIGN_IN_ROLES.includes(v.role) && !v.phoneE164) {
      ctx.addIssue({
        code: 'custom',
        path: ['phoneE164'],
        message: 'Crew sign in by phone; phone required',
      });
    }
    if (!PHONE_SIGN_IN_ROLES.includes(v.role) && !v.email) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'Office staff sign in by email; email required',
      });
    }
  });
export type InviteEmployeeInput = z.infer<typeof inviteEmployeeInput>;
export const inviteEmployeeOutput = idResult.extend({
  uid: z.string(),
  passwordSetupLink: z.string().url().nullable(),
});
export type InviteEmployeeOutput = z.infer<typeof inviteEmployeeOutput>;

/** operators-updateEmployee. Changing role bumps claimsVersion and revokes refresh tokens. */
export const updateEmployeeInput = z.strictObject({
  targetOperatorId,
  uid: docId,
  role: employeeRole.optional(),
  displayName: nonEmptyText(100).optional(),
  employeeNumber: z.string().trim().min(1).max(32).nullable().optional(),
  homeStationId: docId.nullable().optional(),
});
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeInput>;
export const employeeStatusOutput = idResult.extend({ status: z.enum(USER_STATUS_VALUES) });

/** operators-deactivateEmployee: disables Auth user, revokes tokens, bumps cv, closes open shift. */
export const deactivateEmployeeInput = z.strictObject({ targetOperatorId, uid: docId, reason });
export type DeactivateEmployeeInput = z.infer<typeof deactivateEmployeeInput>;

export const reactivateEmployeeInput = z.strictObject({ targetOperatorId, uid: docId, reason });
export type ReactivateEmployeeInput = z.infer<typeof reactivateEmployeeInput>;

/** operators-setPermissionOverrides: grants/revokes on top of role defaults (platform-only perms always stripped). */
export const setPermissionOverridesInput = z.strictObject({
  targetOperatorId,
  uid: docId,
  grants: z.array(permission).max(50),
  revokes: z.array(permission).max(50),
  reason,
});
export type SetPermissionOverridesInput = z.infer<typeof setPermissionOverridesInput>;
export const setPermissionOverridesOutput = idResult.extend({
  effectivePermissions: z.array(permission),
});
