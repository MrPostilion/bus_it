/**
 * Pure seat-layout editor model (no React). A layout is a rows x columns grid on one deck.
 * Seats are labelled automatically (row number + letter, e.g. "3B") so labels stay unique.
 * Output matches `seatLayoutDefinition` in @bus-it/shared; the UI re-validates with that schema.
 */
import {
  MAX_LAYOUT_COLUMNS,
  MAX_LAYOUT_ROWS,
  MAX_SEATS_PER_BUS,
  seatLayoutDefinition,
  type SeatCellType,
  type SeatLayoutDefinition,
  type SeatLayoutDoc,
} from '@bus-it/shared';

export interface EditorCell {
  type: SeatCellType;
  isEmergencyExit: boolean;
}

export interface EditorGrid {
  name: string;
  rows: number;
  columns: number;
  /** cells[row][col] */
  cells: EditorCell[][];
}

export type Tool = 'SEAT' | 'AISLE' | 'DRIVER' | 'DOOR' | 'EXIT' | 'TOILET' | 'STAIRS' | 'EMPTY';

export const TOOLS: readonly { id: Tool; label: string }[] = [
  { id: 'SEAT', label: 'Seat' },
  { id: 'AISLE', label: 'Aisle' },
  { id: 'DRIVER', label: 'Driver' },
  { id: 'DOOR', label: 'Door' },
  { id: 'EXIT', label: 'Emergency exit' },
  { id: 'TOILET', label: 'Toilet' },
  { id: 'STAIRS', label: 'Stairs' },
  { id: 'EMPTY', label: 'Empty / erase' },
];

const empty = (): EditorCell => ({ type: 'EMPTY', isEmergencyExit: false });

export const clamp = (n: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.trunc(n) || min));

function blank(rows: number, columns: number): EditorCell[][] {
  return Array.from({ length: rows }, () => Array.from({ length: columns }, empty));
}

export type Preset = '2x2' | '2x3' | 'custom';

/** Row 0 holds the driver (left) and the entry door (right); the rest are passenger rows. */
export function createPreset(preset: Preset, rows = 11, customColumns = 5): EditorGrid {
  const r = clamp(rows, 2, MAX_LAYOUT_ROWS);
  if (preset === 'custom') {
    const columns = clamp(customColumns, 1, MAX_LAYOUT_COLUMNS);
    const cells = blank(r, columns);
    cells[0]![0] = { type: 'DRIVER', isEmergencyExit: false };
    return relabelSafe({ name: 'Custom layout', rows: r, columns, cells });
  }
  const pattern =
    preset === '2x2'
      ? ['SEAT', 'SEAT', 'AISLE', 'SEAT', 'SEAT']
      : ['SEAT', 'SEAT', 'AISLE', 'SEAT', 'SEAT', 'SEAT'];
  const columns = pattern.length;
  const cells = blank(r, columns);
  for (let row = 1; row < r; row++) {
    pattern.forEach((t, col) => {
      cells[row]![col] = { type: t as SeatCellType, isEmergencyExit: false };
    });
  }
  cells[0]![0] = { type: 'DRIVER', isEmergencyExit: false };
  cells[0]![columns - 1] = { type: 'DOOR', isEmergencyExit: false };
  const aisle = cells[0]![2];
  if (aisle) cells[0]![2] = { type: 'AISLE', isEmergencyExit: false };
  return { name: preset === '2x2' ? 'Standard 2x2' : 'Standard 2x3', rows: r, columns, cells };
}

function relabelSafe(g: EditorGrid): EditorGrid {
  return g;
}

export function setCell(grid: EditorGrid, row: number, col: number, tool: Tool): EditorGrid {
  const cells = grid.cells.map((r) => r.map((c) => ({ ...c })));
  const current = cells[row]?.[col];
  if (!current) return grid;
  if (tool === 'DRIVER') {
    // Exactly one driver cell: moving it clears the previous one.
    for (const r of cells) for (const c of r) if (c.type === 'DRIVER') Object.assign(c, empty());
  }
  if (tool === 'EXIT') {
    cells[row]![col] =
      current.type === 'DOOR'
        ? { type: 'DOOR', isEmergencyExit: !current.isEmergencyExit }
        : { type: 'DOOR', isEmergencyExit: true };
  } else {
    cells[row]![col] = { type: tool, isEmergencyExit: false };
  }
  return { ...grid, cells };
}

export function resize(grid: EditorGrid, rows: number, columns: number): EditorGrid {
  const r = clamp(rows, 1, MAX_LAYOUT_ROWS);
  const c = clamp(columns, 1, MAX_LAYOUT_COLUMNS);
  const cells = blank(r, c);
  for (let i = 0; i < Math.min(r, grid.rows); i++) {
    for (let j = 0; j < Math.min(c, grid.columns); j++) cells[i]![j] = { ...grid.cells[i]![j]! };
  }
  return { ...grid, rows: r, columns: c, cells };
}

export interface LabelledCell extends EditorCell {
  row: number;
  col: number;
  seatLabel: string | null;
  isWindow: boolean;
}

/** Assigns seat labels (row number counts only rows that contain seats; letters run left to right). */
export function labelGrid(grid: EditorGrid): LabelledCell[][] {
  let seatRow = 0;
  return grid.cells.map((rowCells, row) => {
    const seatCols = rowCells.flatMap((c, col) => (c.type === 'SEAT' ? [col] : []));
    if (seatCols.length > 0) seatRow += 1;
    return rowCells.map((c, col) => {
      const idx = seatCols.indexOf(col);
      const isSeat = c.type === 'SEAT';
      return {
        ...c,
        row,
        col,
        seatLabel: isSeat ? `${seatRow}${String.fromCharCode(65 + idx)}` : null,
        isWindow: isSeat && (idx === 0 || idx === seatCols.length - 1),
      };
    });
  });
}

export function toDefinition(grid: EditorGrid): SeatLayoutDefinition {
  const cells = labelGrid(grid)
    .flat()
    .filter((c) => c.type !== 'EMPTY')
    .map((c) => ({
      row: c.row,
      col: c.col,
      deck: 0,
      type: c.type,
      seatLabel: c.seatLabel,
      isEmergencyExit: c.isEmergencyExit,
      isWindow: c.isWindow,
    }));
  return { name: grid.name.trim(), decks: 1, rows: grid.rows, columns: grid.columns, cells };
}

export function fromDoc(
  doc: Pick<SeatLayoutDoc, 'name' | 'rows' | 'columns' | 'cells'>,
): EditorGrid {
  const cells = blank(doc.rows, doc.columns);
  for (const c of doc.cells) {
    if (c.deck !== 0) continue;
    const slot = cells[c.row]?.[c.col];
    if (slot) cells[c.row]![c.col] = { type: c.type, isEmergencyExit: c.isEmergencyExit };
  }
  return { name: doc.name, rows: doc.rows, columns: doc.columns, cells };
}

export interface GridStats {
  seats: number;
  drivers: number;
  doors: number;
  exits: number;
}

export function stats(grid: EditorGrid): GridStats {
  const out: GridStats = { seats: 0, drivers: 0, doors: 0, exits: 0 };
  for (const r of grid.cells)
    for (const c of r) {
      if (c.type === 'SEAT') out.seats += 1;
      if (c.type === 'DRIVER') out.drivers += 1;
      if (c.type === 'DOOR') out.doors += 1;
      if (c.isEmergencyExit) out.exits += 1;
    }
  return out;
}

/** Validation messages from the shared schema plus friendly extras. Empty array = valid. */
export function validate(grid: EditorGrid): string[] {
  const messages: string[] = [];
  if (grid.name.trim().length === 0) messages.push('Give the layout a name.');
  const s = stats(grid);
  if (s.drivers !== 1) messages.push('Place exactly one driver cell.');
  if (s.seats < 1) messages.push('Add at least one seat.');
  if (s.seats > MAX_SEATS_PER_BUS)
    messages.push(`A bus can have at most ${MAX_SEATS_PER_BUS} seats.`);
  const parsed = seatLayoutDefinition.safeParse(toDefinition(grid));
  if (!parsed.success && messages.length === 0) {
    for (const i of parsed.error.issues) messages.push(i.message);
  }
  return messages;
}
