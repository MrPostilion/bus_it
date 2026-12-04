import { describe, expect, it } from 'vitest';
import { seatLayoutDefinition } from '@bus-it/shared';
import {
  createPreset,
  fromDoc,
  labelGrid,
  resize,
  setCell,
  stats,
  toDefinition,
  validate,
} from './seat-layout';

describe('seat layout editor model', () => {
  it('2x2 preset: capacity, valid against the shared schema', () => {
    const g = createPreset('2x2', 11);
    expect(g.columns).toBe(5);
    expect(stats(g).seats).toBe(40);
    expect(validate(g)).toEqual([]);
    expect(seatLayoutDefinition.safeParse(toDefinition(g)).success).toBe(true);
  });

  it('2x3 preset has 5 seats per row', () => {
    const g = createPreset('2x3', 11);
    expect(g.columns).toBe(6);
    expect(stats(g).seats).toBe(50);
  });

  it('labels are unique and skip aisles', () => {
    const labels = labelGrid(createPreset('2x2', 4))
      .flat()
      .flatMap((c) => (c.seatLabel ? [c.seatLabel] : []));
    expect(labels.slice(0, 4)).toEqual(['1A', '1B', '1C', '1D']);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('only one driver cell; moving it clears the old one', () => {
    let g = createPreset('2x2', 4);
    g = setCell(g, 1, 0, 'DRIVER');
    expect(stats(g).drivers).toBe(1);
    expect(g.cells[0]![0]!.type).toBe('EMPTY');
  });

  it('emergency exit toggles on door cells', () => {
    let g = createPreset('custom', 5, 4);
    g = setCell(g, 2, 3, 'EXIT');
    expect(g.cells[2]![3]).toEqual({ type: 'DOOR', isEmergencyExit: true });
    g = setCell(g, 2, 3, 'EXIT');
    expect(g.cells[2]![3]!.isEmergencyExit).toBe(false);
  });

  it('custom grid without seats is invalid', () => {
    const msgs = validate(createPreset('custom', 5, 4));
    expect(msgs.join(' ')).toMatch(/seat/i);
  });

  it('round-trips through a stored document', () => {
    const g = createPreset('2x2', 6);
    const def = toDefinition(g);
    const back = fromDoc({
      name: def.name,
      rows: def.rows,
      columns: def.columns,
      cells: def.cells.map((c) => ({ ...c, deck: c.deck ?? 0, seatLabel: c.seatLabel ?? null })),
    });
    expect(stats(back)).toEqual(stats(g));
  });

  it('resize keeps existing cells', () => {
    const g = resize(createPreset('2x2', 6), 8, 5);
    expect(g.rows).toBe(8);
    expect(g.cells[1]![0]!.type).toBe('SEAT');
    expect(g.cells[7]![0]!.type).toBe('EMPTY');
  });
});
