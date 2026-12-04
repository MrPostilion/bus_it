/** Week 1 — auth module callables. */
import { z } from 'zod';
import { ROLE_VALUES } from '../roles.js';
import { USER_STATUS_VALUES } from '../enums.js';
import {
  docId,
  email,
  emptyInput,
  idResult,
  nonEmptyText,
  permission,
  phoneE164,
  reason,
} from './common.js';

/** auth-getMyProfile: returns (and lazily creates, for customers) users/{uid}. */
export const getMyProfileInput = emptyInput;
export const getMyProfileOutput = z.object({
  uid: z.string(),
  role: z.enum(ROLE_VALUES),
  operatorId: z.string().nullable(),
  operatorName: z.string().nullable(),
  status: z.enum(USER_STATUS_VALUES),
  displayName: z.string(),
  phoneE164: z.string().nullable(),
  email: z.string().nullable(),
  permissions: z.array(permission),
  mfaEnrolled: z.boolean(),
  mfaRequired: z.boolean(),
});
export type GetMyProfileOutput = z.infer<typeof getMyProfileOutput>;

export const updateMyProfileInput = z.strictObject({
  displayName: nonEmptyText(100).optional(),
  email: email.nullable().optional(),
});
export type UpdateMyProfileInput = z.infer<typeof updateMyProfileInput>;
export const updateMyProfileOutput = getMyProfileOutput;

/** auth-createPlatformUser (PLATFORM_SUPER_ADMIN only). Sends a password-setup link; MFA enrolment forced at first sign-in. */
export const createPlatformUserInput = z.strictObject({
  email,
  displayName: nonEmptyText(100),
  role: z.enum(['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT']),
  phoneE164: phoneE164.optional(),
});
export type CreatePlatformUserInput = z.infer<typeof createPlatformUserInput>;
export const createPlatformUserOutput = idResult.extend({
  passwordSetupLink: z.string().url().nullable(),
});

export const deactivatePlatformUserInput = z.strictObject({ uid: docId, reason });
export type DeactivatePlatformUserInput = z.infer<typeof deactivatePlatformUserInput>;
export const deactivatePlatformUserOutput = idResult;
