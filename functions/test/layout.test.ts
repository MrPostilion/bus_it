import { describe, expect, it } from 'vitest';
import { AppErrorCode, seatLayoutDefinition, type SeatLayoutDefinition } from '@bus-it/shared';
import { AppError } from '../src/lib/errors.js';
import { Instant } from '../src/lib/store.js';
import { generateTripSeats, standardLayout, validateLayout } from '../src/modules/fleet/layout.js';

const cell = (
  row: number,
  col: number,
  type: SeatLayoutDefinition['cells'][number]['type'],
  seatLabel: string | null = null,
  extra: Partial<SeatLayoutDefinition['cells'][number]> = {},
): SeatLayoutDefinition['cells'][number] => ({
  row,
  col,
  deck: 0,
  type,
  seatLabel,
  isEmergencyExit: false,
  isWindow: false,
  ...extra,
});

function fails(def: unknown): AppError {
  try {
    validateLayout(def);
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected validation failure');
}

describe('standardLayout + validateLayout', () => {
  it('builds a valid 2x2 coach with aisle, driver and door', () => {
    const l = validateLayout(standardLayout({ name: '2x2', sides: [2, 2], seatRows: 10 }));
    expect(l.columns).toBe(5);
    expect(l.seatCount).toBe(40);
    expect(l.seatLabels).toHaveLength(40);
    expect(new Set(l.seatLabels).size).toBe(40);
    expect(l.seatLabels.slice(0, 4)).toEqual(['1A', '1B', '1C', '1D']);
    expect(l.cells.filter((c) => c.type === 'DRIVER')).toHaveLength(1);
    expect(l.cells.filter((c) => c.type === 'DOOR')).toHaveLength(1);
    expect(l.cells.some((c) => c.type === 'AISLE')).toBe(true);
  });

  it('builds a valid 2x3 layout (6 columns incl. aisle) and marks windows/exits', () => {
    const l = validateLayout(
      standardLayout({ name: '2x3', sides: [2, 3], seatRows: 12, emergencyExitRows: [6] }),
    );
    expect(l.columns).toBe(6);
    expect(l.seatCount).toBe(60);
    const exits = l.cells.filter((c) => c.isEmergencyExit);
    expect(exits).toHaveLength(2);
    expect(exits.every((c) => c.isWindow && c.row === 6)).toBe(true);
  });

  it('accepts a custom grid with doors, toilet and emergency exit cells', () => {
    const def: SeatLayoutDefinition = {
      name: 'minibus',
      decks: 1,
      rows: 3,
      columns: 3,
      cells: [
        cell(0, 0, 'DRIVER'),
        cell(0, 1, 'EMPTY'),
        cell(0, 2, 'DOOR', null, { isEmergencyExit: true }),
        cell(1, 0, 'SEAT', '1A', { isWindow: true }),
        cell(1, 1, 'AISLE'),
        cell(1, 2, 'SEAT', '1B', { isWindow: true }),
        cell(2, 0, 'TOILET'),
      ],
    };
    const l = validateLayout(def);
    expect(l.seatCount).toBe(2);
  });

  it('supports a second deck', () => {
    const def: SeatLayoutDefinition = {
      name: 'dd',
      decks: 2,
      rows: 2,
      columns: 3,
      cells: [
        cell(0, 0, 'DRIVER'),
        cell(1, 0, 'SEAT', '1A'),
        { ...cell(0, 0, 'SEAT', 'U1'), deck: 1 },
        { ...cell(0, 1, 'STAIRS'), deck: 1 },
      ],
    };
    expect(validateLayout(def).seatLabels).toEqual(['1A', 'U1']);
  });

  it('rejects: no driver, two drivers, driver off deck 0', () => {
    const base = standardLayout({ name: 'x', sides: [2, 2], seatRows: 2 });
    const noDriver = { ...base, cells: base.cells.filter((c) => c.type !== 'DRIVER') };
    expect(fails(noDriver).code).toBe(AppErrorCode.VALIDATION_FAILED);
    const two = { ...base, cells: [...base.cells, cell(1, 2, 'DRIVER')] };
    // (1,2) is the aisle: also a duplicate position
    expect(fails(two).fields).toBeDefined();
    const deck1 = {
      ...base,
      decks: 2,
      cells: base.cells.map((c) => (c.type === 'DRIVER' ? { ...c, deck: 1 } : c)),
    };
    expect(fails(deck1).fields).toBeDefined();
  });

  it('rejects duplicate seat labels, duplicate positions and cells outside the grid', () => {
    const base = standardLayout({ name: 'x', sides: [2, 2], seatRows: 2 });
    const dupLabel = {
      ...base,
      cells: base.cells.map((c) => (c.seatLabel === '2A' ? { ...c, seatLabel: '1A' } : c)),
    };
    expect(
      fails(dupLabel).fields?.[
        'cells.' + base.cells.findIndex((c) => c.seatLabel === '2A') + '.seatLabel'
      ],
    ).toBeDefined();
    const outside = { ...base, cells: [...base.cells, cell(9, 0, 'EMPTY')] };
    expect(fails(outside).code).toBe(AppErrorCode.VALIDATION_FAILED);
    const dupPos = { ...base, cells: [...base.cells, cell(1, 0, 'EMPTY')] };
    expect(fails(dupPos).code).toBe(AppErrorCode.VALIDATION_FAILED);
  });

  it('rejects seats without labels, labels on non-seats and 0 or >100 seats', () => {
    const base = standardLayout({ name: 'x', sides: [2, 2], seatRows: 2 });
    const unlabelled = {
      ...base,
      cells: base.cells.map((c) => (c.seatLabel === '1A' ? { ...c, seatLabel: null } : c)),
    };
    expect(fails(unlabelled).code).toBe(AppErrorCode.VALIDATION_FAILED);
    const labelledAisle = {
      ...base,
      cells: base.cells.map((c) => (c.type === 'AISLE' ? { ...c, seatLabel: 'ZZ' } : c)),
    };
    expect(fails(labelledAisle).code).toBe(AppErrorCode.VALIDATION_FAILED);
    const none = { ...base, cells: base.cells.filter((c) => c.type !== 'SEAT') };
    expect(fails(none).code).toBe(AppErrorCode.VALIDATION_FAILED);
    // 26 rows of 4 = 104 seats > 100
    const big = standardLayout({ name: 'big', sides: [2, 2], seatRows: 26 });
    expect(seatLayoutDefinition.safeParse(big).success).toBe(false);
    expect(fails(big).code).toBe(AppErrorCode.VALIDATION_FAILED);
  });

  it('is deterministic: cells sorted by deck/row/col and seatLabels follow', () => {
    const base = standardLayout({ name: 'x', sides: [2, 2], seatRows: 2 });
    const shuffled = { ...base, cells: [...base.cells].reverse() };
    expect(validateLayout(shuffled).seatLabels).toEqual(validateLayout(base).seatLabels);
  });
});

describe('generateTripSeats', () => {
  it('creates one AVAILABLE doc per seat cell with no PII and capacity == seatCount', () => {
    const l = validateLayout(standardLayout({ name: '2x2', sides: [2, 2], seatRows: 3 }));
    const seats = generateTripSeats(l, 'trip1', 'op1', new Instant(0));
    expect(seats).toHaveLength(l.seatCount);
    expect(seats.map((s) => s.seatLabel)).toEqual(l.seatLabels);
    expect(
      seats.every((s) => s.status === 'AVAILABLE' && s.holdId === null && s.operatorId === 'op1'),
    ).toBe(true);
    expect(Object.keys(seats[0] as object).sort()).not.toContain('passengerName');
  });
});
