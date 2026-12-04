/** Week 1 — operators / tenancy callables. */
import { z } from 'zod';
import { OPERATOR_STATUS_VALUES } from '../enums.js';
import {
  basisPoints,
  docId,
  email,
  idResult,
  nonEmptyText,
  optionalText,
  phoneE164,
  reason,
  slug,
  amountMinor,
} from './common.js';
import { BOOKING_FEE_BORNE_BY_VALUES } from '../enums.js';

export const operatorSettingsInput = z.strictObject({
  bookingOpenDaysAhead: z.number().int().min(1).max(180).default(60),
  onlineBookingCloseMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .default(30),
  counterBookingCloseMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .default(5),
  supportPhoneE164: phoneE164.nullable().default(null),
});
export type OperatorSettingsInput = z.infer<typeof operatorSettingsInput>;

/**
 * Patch form of the settings: NO defaults, so omitted keys stay unchanged
 * (a zod .partial() of the defaulted schema would re-apply defaults and silently reset settings).
 */
export const operatorSettingsPatchInput = z.strictObject({
  bookingOpenDaysAhead: z.number().int().min(1).max(180).optional(),
  onlineBookingCloseMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
  counterBookingCloseMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
  supportPhoneE164: phoneE164.nullable().optional(),
});
export type OperatorSettingsPatchInput = z.infer<typeof operatorSettingsPatchInput>;

const operatorProfileFields = {
  name: nonEmptyText(120),
  tradingName: optionalText(120),
  slug,
  registrationNumber: nonEmptyText(40),
  tpin: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'TPIN is 10 digits')
    .nullable()
    .optional(),
  roadServicePermitNumber: optionalText(60),
  contactEmail: email,
  contactPhoneE164: phoneE164,
  physicalAddress: nonEmptyText(300),
};

/** Initial admin for a new operator; receives OPERATOR_ADMIN claims on activation. */
export const initialAdminInput = z.strictObject({
  email,
  displayName: nonEmptyText(100),
  phoneE164: phoneE164.optional(),
});

/** operators-submitApplication: any signed-in email user applies; creates PENDING_APPROVAL operator. */
export const submitOperatorApplicationInput = z.strictObject({
  ...operatorProfileFields,
  idempotencyKey: z.uuid(),
});
export type SubmitOperatorApplicationInput = z.infer<typeof submitOperatorApplicationInput>;
export const submitOperatorApplicationOutput = idResult.extend({
  status: z.literal('PENDING_APPROVAL'),
});

/** operators-createOperator (platform): onboard directly (acceptance criterion 1). */
export const createOperatorInput = z.strictObject({
  ...operatorProfileFields,
  initialAdmin: initialAdminInput,
  settings: operatorSettingsInput.optional(),
  activateImmediately: z.boolean().default(false),
  idempotencyKey: z.uuid(),
});
export type CreateOperatorInput = z.infer<typeof createOperatorInput>;
export const createOperatorOutput = idResult.extend({
  status: z.enum(OPERATOR_STATUS_VALUES),
  initialAdminUid: z.string(),
  passwordSetupLink: z.string().url().nullable(),
});
export type CreateOperatorOutput = z.infer<typeof createOperatorOutput>;

export const approveOperatorInput = z.strictObject({ operatorId: docId, note: optionalText(500) });
export type ApproveOperatorInput = z.infer<typeof approveOperatorInput>;
export const operatorStatusOutput = idResult.extend({ status: z.enum(OPERATOR_STATUS_VALUES) });

export const suspendOperatorInput = z.strictObject({ operatorId: docId, reason });
export type SuspendOperatorInput = z.infer<typeof suspendOperatorInput>;

export const reactivateOperatorInput = z.strictObject({ operatorId: docId, reason });
export type ReactivateOperatorInput = z.infer<typeof reactivateOperatorInput>;

/**
 * operators-updateOperator. Operator admins update their own operator (tenant from claims);
 * platform admins pass targetOperatorId. slug and registrationNumber are platform-only edits.
 */
export const updateOperatorInput = z.strictObject({
  targetOperatorId: docId.optional(),
  name: nonEmptyText(120).optional(),
  tradingName: optionalText(120),
  slug: slug.optional(),
  registrationNumber: nonEmptyText(40).optional(),
  tpin: z
    .string()
    .trim()
    .regex(/^\d{10}$/)
    .nullable()
    .optional(),
  roadServicePermitNumber: optionalText(60),
  contactEmail: email.optional(),
  contactPhoneE164: phoneE164.optional(),
  physicalAddress: nonEmptyText(300).optional(),
  logoPath: z.string().max(300).nullable().optional(),
  settings: operatorSettingsPatchInput.optional(),
});
export type UpdateOperatorInput = z.infer<typeof updateOperatorInput>;
export const updateOperatorOutput = idResult;

/** Week 6 — payments-setCommissionRule (platform). Defined here because it is operator config. */
export const setCommissionRuleInput = z.strictObject({
  operatorId: docId,
  ticketPercentBp: basisPoints,
  bookingFeeMinor: amountMinor.default(0),
  bookingFeeBorneBy: z.enum(BOOKING_FEE_BORNE_BY_VALUES).default('CUSTOMER'),
  parcelPercentBp: basisPoints.default(0),
  parcelFixedFeeMinor: amountMinor.default(0),
  exempt: z.boolean().default(false),
  exemptRouteIds: z.array(docId).max(200).default([]),
  effectiveFrom: z.iso.datetime({ offset: true }),
  reason,
});
export type SetCommissionRuleInput = z.infer<typeof setCommissionRuleInput>;
export const setCommissionRuleOutput = idResult.extend({ version: z.number().int() });
