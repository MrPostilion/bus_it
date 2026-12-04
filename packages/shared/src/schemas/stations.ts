/** Week 1 — cities and stations (module: routes; callables routes-upsertCity, routes-createStation, routes-updateStation). */
import { z } from 'zod';
import { RECORD_STATUS_VALUES } from '../enums.js';
import {
  docId,
  idResult,
  latLng,
  nonEmptyText,
  shortCode,
  slug,
  targetOperatorId,
} from './common.js';

/** routes-upsertCity (platform, city:manage). id is the slug. */
export const upsertCityInput = z.strictObject({
  id: slug,
  name: nonEmptyText(80),
  province: nonEmptyText(80),
  countryCode: z.string().length(2).toUpperCase().default('ZM'),
  location: latLng,
  isPopular: z.boolean().default(false),
  status: z.enum(RECORD_STATUS_VALUES).default('ACTIVE'),
});
export type UpsertCityInput = z.infer<typeof upsertCityInput>;
export const upsertCityOutput = idResult;

/**
 * routes-createStation. Operator staff create operator-owned stations (operatorId from claims).
 * Platform staff create shared termini by setting `shared: true` (operatorId = null), or act
 * for an operator with targetOperatorId.
 */
export const createStationInput = z.strictObject({
  targetOperatorId,
  shared: z.boolean().default(false),
  code: shortCode,
  name: nonEmptyText(120),
  cityId: slug,
  address: nonEmptyText(300),
  location: latLng,
  isBoardingPoint: z.boolean().default(true),
  isParcelCounter: z.boolean().default(false),
});
export type CreateStationInput = z.infer<typeof createStationInput>;
export const createStationOutput = idResult;

export const updateStationInput = z.strictObject({
  targetOperatorId,
  stationId: docId,
  name: nonEmptyText(120).optional(),
  address: nonEmptyText(300).optional(),
  location: latLng.optional(),
  isBoardingPoint: z.boolean().optional(),
  isParcelCounter: z.boolean().optional(),
  status: z.enum(RECORD_STATUS_VALUES).optional(),
});
export type UpdateStationInput = z.infer<typeof updateStationInput>;
export const updateStationOutput = idResult;
