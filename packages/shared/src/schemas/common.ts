/**
 * Reusable Zod building blocks for callable contracts. All callable inputs use
 * z.strictObject so unknown fields are rejected (mass-assignment protection).
 * Wire format: instants are ISO-8601 UTC strings; money is integer minor units.
 */
import { z } from 'zod';
import { PERMISSION_VALUES } from '../roles.js';

/** Firestore auto-ids and our generated ids: 1-128 safe chars, no '/'. */
export const docId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid id');

/** Lowercase slug, e.g. city ids "lusaka", "kapiri-mposhi". */
export const slug = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug');

export const shortCode = z
  .string()
  .trim()
  .min(2)
  .max(16)
  .regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and dashes only')
  .transform((s) => s.toUpperCase());

export const nonEmptyText = (max = 200) => z.string().trim().min(1).max(max);
export const optionalText = (max = 500) => z.string().trim().max(max).nullable().optional();

/** E.164 phone number. Zambian mobiles are +260 7x/9x xxxxxxx. */
export const phoneE164 = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Phone must be E.164, e.g. +260971234567');

export const ZAMBIAN_MOBILE_REGEX = /^\+260(7[5-7]|9[5-7])\d{7}$/;
export const zambianMobile = phoneE164.regex(ZAMBIAN_MOBILE_REGEX, 'Not a Zambian mobile number');

export const email = z
  .email()
  .max(254)
  .transform((s) => s.toLowerCase());

/** ISO-8601 instant with offset (store/compare as UTC). */
export const isoDateTime = z.iso.datetime({ offset: true });
/** Calendar date YYYY-MM-DD (Africa/Lusaka business date). */
export const isoDate = z.iso.date();

export const amountMinor = z.number().int().nonnegative().max(1_000_000_000_00);
export const positiveAmountMinor = z.number().int().positive().max(1_000_000_000_00);
export const basisPoints = z.number().int().min(0).max(10_000);
export const currency = z.literal('ZMW');

export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
export const latLng = z.strictObject({ lat: latitude, lng: longitude });

/** Client-generated UUID; required on every non-idempotent-by-nature mutation. */
export const idempotencyKey = z.uuid();

export const permission = z.enum(PERMISSION_VALUES);

/**
 * Platform roles may act on a specific tenant by passing targetOperatorId (audited as
 * cross-tenant). Operator roles must omit it or pass their own id; anything else is
 * rejected with TENANT_MISMATCH. The tenant is otherwise always taken from token claims.
 */
export const targetOperatorId = docId.optional();

export const pageRequest = z.strictObject({
  pageSize: z.number().int().min(1).max(100).default(25),
  /** Opaque cursor returned by the previous page. */
  cursor: z.string().max(512).nullable().optional(),
});
export type PageRequest = z.infer<typeof pageRequest>;

export const pageInfo = z.object({
  nextCursor: z.string().nullable(),
});

export const idResult = z.object({ id: docId });
export type IdResult = z.infer<typeof idResult>;

export const emptyInput = z.strictObject({});
export const okResult = z.object({ ok: z.literal(true) });

export const reason = z.string().trim().min(3).max(500);
