/**
 * Pure seat-layout logic: validation, derived fields, standard templates (2x2, 2x3) and
 * trip seat generation. No Firebase. Layouts are grids of typed cells per deck; the Zod
 * `seatLayoutDefinition` in @bus-it/shared is the contract, `validateLayout` re-applies it
 * server-side so services never trust a handler's parse alone.
 */
import {
  AppErrorCode,
  MAX_SEATS_PER_BUS,
  seatLayoutDefinition,
  SeatCellType,
  SeatStatus,
  type SeatLayoutCell,
  type SeatLayoutDefinition,
  type SeatLayoutDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import { AppError, zodFieldErrors } from '../../lib/errors.js';
import type { Instant } from '../../lib/store.js';

export interface DerivedLayout {
  cells: SeatLayoutCell[];
  seatLabels: string[];
  seatCount: number;
}

/** Validates a layout definition (throws VALIDATION_FAILED) and returns its derived fields. */
export function validateLayout(def: unknown): SeatLayoutDefinition & DerivedLayout {
  const parsed = seatLayoutDefinition.safeParse(def);
  if (!parsed.success) {
    throw new AppError(
      AppErrorCode.VALIDATION_FAILED,
      'Invalid seat layout',
      undefined,
      zodFieldErrors(parsed.error),
    );
  }
  const layout = parsed.data;
  const cells: SeatLayoutCell[] = [...layout.cells]
    .map((c) => ({ ...c, seatLabel: c.type === SeatCellType.SEAT ? c.seatLabel : null }))
    .sort((a, b) => a.deck - b.deck || a.row - b.row || a.col - b.col);
  const seatLabels = cells
    .filter((c) => c.type === SeatCellType.SEAT)
    .map((c) => c.seatLabel as string);
  if (seatLabels.length < 1 || seatLabels.length > MAX_SEATS_PER_BUS) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Seat count out of range');
  }
  return { ...layout, cells, seatLabels, seatCount: seatLabels.length };
}

export interface StandardLayoutOptions {
  name: string;
  /** Seats per side of the aisle: 2x2 = [2,2], 2x3 = [2,3], 3x2 = [3,2]. */
  sides: readonly [number, number];
  /** Number of passenger rows (excluding the front driver row). */
  seatRows: number;
  /** 1-based seat rows that are emergency exits (their window seats get isEmergencyExit). */
  emergencyExitRows?: readonly number[];
}

const LETTERS = 'ABCDEFG';

/**
 * Builds a single-deck layout: row 0 = driver (col 0) and front door (last col); then
 * `seatRows` rows of [left seats] AISLE [right seats]. Labels are "<row><letter>" (1A, 1B...).
 */
export function standardLayout(o: StandardLayoutOptions): SeatLayoutDefinition {
  const [left, right] = o.sides;
  const columns = left + 1 + right;
  const cells: SeatLayoutDefinition['cells'] = [];
  cells.push({
    row: 0,
    col: 0,
    deck: 0,
    type: 'DRIVER',
    seatLabel: null,
    isEmergencyExit: false,
    isWindow: false,
  });
  for (let c = 1; c < columns - 1; c++) {
    cells.push({
      row: 0,
      col: c,
      deck: 0,
      type: c === left ? 'AISLE' : 'EMPTY',
      seatLabel: null,
      isEmergencyExit: false,
      isWindow: false,
    });
  }
  cells.push({
    row: 0,
    col: columns - 1,
    deck: 0,
    type: 'DOOR',
    seatLabel: null,
    isEmergencyExit: false,
    isWindow: false,
  });
  for (let r = 1; r <= o.seatRows; r++) {
    let letter = 0;
    for (let c = 0; c < columns; c++) {
      if (c === left) {
        cells.push({
          row: r,
          col: c,
          deck: 0,
          type: 'AISLE',
          seatLabel: null,
          isEmergencyExit: false,
          isWindow: false,
        });
        continue;
      }
      const isWindow = c === 0 || c === columns - 1;
      cells.push({
        row: r,
        col: c,
        deck: 0,
        type: 'SEAT',
        seatLabel: `${r}${LETTERS[letter++]}`,
        isEmergencyExit: isWindow && (o.emergencyExitRows ?? []).includes(r),
        isWindow,
      });
    }
  }
  return { name: o.name, decks: 1, rows: o.seatRows + 1, columns, cells };
}

/** Layout fields for a SeatLayoutDoc (everything but ids/audit/version bookkeeping). */
export function layoutDocFields(
  def: SeatLayoutDefinition & DerivedLayout,
): Pick<
  SeatLayoutDoc,
  'name' | 'decks' | 'rows' | 'columns' | 'cells' | 'seatLabels' | 'seatCount'
> {
  return {
    name: def.name,
    decks: def.decks,
    rows: def.rows,
    columns: def.columns,
    cells: def.cells,
    seatLabels: def.seatLabels,
    seatCount: def.seatCount,
  };
}

/**
 * Seat generation: one AVAILABLE `trips/{tripId}/seats/{seatLabel}` doc per SEAT cell.
 * Used by trips-publishTrip (Week 2). Docs contain no PII.
 */
export function generateTripSeats(
  layout: Pick<SeatLayoutDoc, 'cells'>,
  tripId: string,
  operatorId: string,
  now: Instant,
): TripSeatDoc[] {
  return layout.cells
    .filter((c) => c.type === SeatCellType.SEAT && c.seatLabel)
    .map((c) => ({
      tripId,
      operatorId,
      seatLabel: c.seatLabel as string,
      row: c.row,
      col: c.col,
      deck: c.deck,
      status: SeatStatus.AVAILABLE,
      holdId: null,
      holdExpiresAt: null,
      bookingId: null,
      ticketId: null,
      blockedReason: null,
      version: 0,
      updatedAt: now,
    }));
}

/** Capacity derived from the layout (buses never store a free-typed capacity). */
export const capacityOf = (layout: Pick<SeatLayoutDoc, 'seatCount'>): number => layout.seatCount;
