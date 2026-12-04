/** Week 1 — fleet: seat layouts and buses. */
import { z } from 'zod';
import {
  AMENITY_VALUES,
  BUS_STATUS_VALUES,
  BUS_TYPE_VALUES,
  SEAT_CELL_TYPE_VALUES,
} from '../enums.js';
import { docId, idResult, nonEmptyText, reason, targetOperatorId } from './common.js';

export const MAX_LAYOUT_ROWS = 30;
export const MAX_LAYOUT_COLUMNS = 7;
export const MAX_SEATS_PER_BUS = 100;

export const seatLabel = z
  .string()
  .trim()
  .min(1)
  .max(6)
  .regex(/^[A-Za-z0-9]+$/, 'Seat labels are alphanumeric')
  .transform((s) => s.toUpperCase());

export const seatLayoutCellInput = z.strictObject({
  row: z
    .number()
    .int()
    .min(0)
    .max(MAX_LAYOUT_ROWS - 1),
  col: z
    .number()
    .int()
    .min(0)
    .max(MAX_LAYOUT_COLUMNS - 1),
  deck: z.number().int().min(0).max(1).default(0),
  type: z.enum(SEAT_CELL_TYPE_VALUES),
  seatLabel: seatLabel.nullable().default(null),
  isEmergencyExit: z.boolean().default(false),
  isWindow: z.boolean().default(false),
});
export type SeatLayoutCellInput = z.infer<typeof seatLayoutCellInput>;

/**
 * A layout is a grid (rows x columns per deck) of typed cells. Supports 2x2, 2x3, custom,
 * aisles, driver position, doors and emergency exits. Validation: cells inside the grid,
 * one cell per position, SEAT cells have unique labels, non-SEAT cells have none, exactly
 * one DRIVER cell on deck 0, 1..100 seats.
 */
export const seatLayoutDefinition = z
  .strictObject({
    name: nonEmptyText(80),
    decks: z.number().int().min(1).max(2).default(1),
    rows: z.number().int().min(1).max(MAX_LAYOUT_ROWS),
    columns: z.number().int().min(1).max(MAX_LAYOUT_COLUMNS),
    cells: z
      .array(seatLayoutCellInput)
      .min(1)
      .max(MAX_LAYOUT_ROWS * MAX_LAYOUT_COLUMNS * 2),
  })
  .superRefine((layout, ctx) => {
    const positions = new Set<string>();
    const labels = new Set<string>();
    let seats = 0;
    let drivers = 0;
    layout.cells.forEach((c, i) => {
      if (c.row >= layout.rows || c.col >= layout.columns || c.deck >= layout.decks) {
        ctx.addIssue({ code: 'custom', path: ['cells', i], message: 'Cell outside the grid' });
      }
      const pos = `${c.deck}:${c.row}:${c.col}`;
      if (positions.has(pos)) {
        ctx.addIssue({ code: 'custom', path: ['cells', i], message: `Duplicate cell at ${pos}` });
      }
      positions.add(pos);
      if (c.type === 'SEAT') {
        seats += 1;
        if (!c.seatLabel) {
          ctx.addIssue({
            code: 'custom',
            path: ['cells', i, 'seatLabel'],
            message: 'Seat needs a label',
          });
        } else if (labels.has(c.seatLabel)) {
          ctx.addIssue({
            code: 'custom',
            path: ['cells', i, 'seatLabel'],
            message: `Duplicate seat label ${c.seatLabel}`,
          });
        } else {
          labels.add(c.seatLabel);
        }
      } else {
        if (c.seatLabel) {
          ctx.addIssue({
            code: 'custom',
            path: ['cells', i, 'seatLabel'],
            message: 'Only seats have labels',
          });
        }
        if (c.type === 'DRIVER') {
          drivers += 1;
          if (c.deck !== 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['cells', i],
              message: 'Driver must be on deck 0',
            });
          }
        }
      }
    });
    if (seats < 1 || seats > MAX_SEATS_PER_BUS) {
      ctx.addIssue({
        code: 'custom',
        path: ['cells'],
        message: `Seat count must be 1..${MAX_SEATS_PER_BUS}`,
      });
    }
    if (drivers !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['cells'],
        message: 'Exactly one DRIVER cell required',
      });
    }
  });
export type SeatLayoutDefinition = z.infer<typeof seatLayoutDefinition>;

export const createSeatLayoutInput = z.strictObject({
  targetOperatorId,
  layout: seatLayoutDefinition,
});
export type CreateSeatLayoutInput = z.infer<typeof createSeatLayoutInput>;
export const createSeatLayoutOutput = idResult.extend({ seatCount: z.number().int() });

/**
 * fleet-updateSeatLayout. If the layout is in use by any trip, a NEW layout document is
 * created (version + 1, previousLayoutId set) and returned; the old one is never mutated.
 * Buses keep pointing at the old layout until updated via fleet-updateBus.
 */
export const updateSeatLayoutInput = z.strictObject({
  targetOperatorId,
  layoutId: docId,
  layout: seatLayoutDefinition,
});
export type UpdateSeatLayoutInput = z.infer<typeof updateSeatLayoutInput>;
export const updateSeatLayoutOutput = idResult.extend({
  seatCount: z.number().int(),
  createdNewVersion: z.boolean(),
});

/** Zambian plates vary in format (e.g. "ABC 1234", "BAG 123 ZM"); normalised for uniqueness. */
export const registrationNumber = z
  .string()
  .trim()
  .min(3)
  .max(15)
  .regex(/^[A-Za-z0-9 -]+$/, 'Letters, digits, spaces and dashes only')
  .transform((s) => s.toUpperCase().replace(/\s+/g, ' '));

export const createBusInput = z.strictObject({
  targetOperatorId,
  registrationNumber,
  fleetNumber: z.string().trim().min(1).max(16).toUpperCase(),
  make: nonEmptyText(60),
  model: nonEmptyText(60),
  year: z.number().int().min(1980).max(2100).nullable().default(null),
  seatLayoutId: docId,
  busType: z.enum(BUS_TYPE_VALUES),
  amenities: z.array(z.enum(AMENITY_VALUES)).max(20).default([]),
  defaultDriverUid: docId.nullable().default(null),
  defaultConductorUid: docId.nullable().default(null),
  photoPath: z.string().max(300).nullable().default(null),
});
export type CreateBusInput = z.infer<typeof createBusInput>;
export const createBusOutput = idResult.extend({ seatingCapacity: z.number().int() });

/** fleet-updateBus. Registration/fleet number changes re-point uniqueness keys transactionally. */
export const updateBusInput = z.strictObject({
  targetOperatorId,
  busId: docId,
  registrationNumber: registrationNumber.optional(),
  fleetNumber: z.string().trim().min(1).max(16).toUpperCase().optional(),
  make: nonEmptyText(60).optional(),
  model: nonEmptyText(60).optional(),
  year: z.number().int().min(1980).max(2100).nullable().optional(),
  seatLayoutId: docId.optional(),
  busType: z.enum(BUS_TYPE_VALUES).optional(),
  amenities: z.array(z.enum(AMENITY_VALUES)).max(20).optional(),
  defaultDriverUid: docId.nullable().optional(),
  defaultConductorUid: docId.nullable().optional(),
  photoPath: z.string().max(300).nullable().optional(),
});
export type UpdateBusInput = z.infer<typeof updateBusInput>;
export const updateBusOutput = idResult;

/** fleet-setBusStatus. Moving out of ACTIVE fails with RESOURCE_IN_USE if non-cancelled future trips use the bus. */
export const setBusStatusInput = z.strictObject({
  targetOperatorId,
  busId: docId,
  status: z.enum(BUS_STATUS_VALUES),
  reason,
});
export type SetBusStatusInput = z.infer<typeof setBusStatusInput>;
export const setBusStatusOutput = idResult.extend({ status: z.enum(BUS_STATUS_VALUES) });
