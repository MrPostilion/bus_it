'use client';
import { useMemo, useState } from 'react';
import { Alert, Field, Input, Select, cn } from '@bus-it/ui';
import {
  TOOLS,
  createPreset,
  labelGrid,
  resize,
  setCell,
  stats,
  validate,
  type EditorGrid,
  type Preset,
  type Tool,
} from '@/lib/seat-layout';

const CELL_STYLE: Record<string, string> = {
  SEAT: 'bg-leaf-100 border-leaf-700 text-leaf-900',
  AISLE: 'bg-navy-50 border-dashed border-navy-300 text-navy-800',
  DRIVER: 'bg-navy-800 border-navy-900 text-white',
  DOOR: 'bg-amber-100 border-amber-700 text-amber-900',
  TOILET: 'bg-navy-100 border-navy-500 text-navy-900',
  STAIRS: 'bg-navy-100 border-navy-500 text-navy-900',
  EMPTY: 'bg-white border-dashed border-navy-200 text-muted-foreground',
};

const CELL_TEXT: Record<string, string> = {
  AISLE: 'Aisle',
  DRIVER: 'Driver',
  DOOR: 'Door',
  TOILET: 'WC',
  STAIRS: 'Stairs',
  EMPTY: '',
};

/** Click-to-paint seat layout editor with live capacity and shared-schema validation. */
export function SeatLayoutEditor({
  grid,
  onChange,
  readOnly = false,
}: {
  grid: EditorGrid;
  onChange: (grid: EditorGrid) => void;
  readOnly?: boolean;
}) {
  const [tool, setTool] = useState<Tool>('SEAT');
  const labelled = useMemo(() => labelGrid(grid), [grid]);
  const s = stats(grid);
  const problems = useMemo(() => validate(grid), [grid]);

  return (
    <div className="flex flex-col gap-4">
      {!readOnly ? (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Start from preset">
            {(c) => (
              <Select
                {...c}
                value=""
                onChange={(e) => {
                  const p = e.target.value as Preset;
                  if (p) onChange({ ...createPreset(p, grid.rows, grid.columns), name: grid.name });
                }}
                className="w-48"
              >
                <option value="">Choose...</option>
                <option value="2x2">2 x 2 (4 per row)</option>
                <option value="2x3">2 x 3 (5 per row)</option>
                <option value="custom">Blank custom grid</option>
              </Select>
            )}
          </Field>
          <Field label="Rows">
            {(c) => (
              <Input
                {...c}
                type="number"
                min={1}
                max={30}
                value={grid.rows}
                onChange={(e) => onChange(resize(grid, Number(e.target.value), grid.columns))}
                className="w-24"
              />
            )}
          </Field>
          <Field label="Columns">
            {(c) => (
              <Input
                {...c}
                type="number"
                min={1}
                max={7}
                value={grid.columns}
                onChange={(e) => onChange(resize(grid, grid.rows, Number(e.target.value)))}
                className="w-24"
              />
            )}
          </Field>
        </div>
      ) : null}

      {!readOnly ? (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Paint with</legend>
          <div role="radiogroup" aria-label="Cell tool" className="flex flex-wrap gap-2">
            {TOOLS.map((t) => (
              <label
                key={t.id}
                className={cn(
                  'cursor-pointer rounded-md border px-3 py-1.5 text-sm font-medium focus-within:ring-2 focus-within:ring-ring',
                  tool === t.id
                    ? 'border-navy-800 bg-navy-800 text-white'
                    : 'border-input bg-white text-navy-800 hover:bg-muted',
                )}
              >
                <input
                  type="radio"
                  name="tool"
                  value={t.id}
                  checked={tool === t.id}
                  onChange={() => setTool(t.id)}
                  className="sr-only"
                />
                {t.label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-2" aria-live="polite">
        <p className="text-sm">
          <strong className="text-lg text-navy-900">{s.seats}</strong> seats | {s.doors} door
          {s.doors === 1 ? '' : 's'} | {s.exits} emergency exit{s.exits === 1 ? '' : 's'} |{' '}
          {s.drivers} driver cell
        </p>
        {problems.length > 0 ? (
          <Alert tone="warning" title="Fix before saving">
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-white p-3">
        <div
          role="group"
          aria-label={`Seat layout, ${grid.rows} rows by ${grid.columns} columns. Front of the bus is at the top.`}
          className="mx-auto grid w-fit gap-1.5"
          style={{ gridTemplateColumns: `repeat(${grid.columns}, 3.25rem)` }}
        >
          <p className="sr-only">Front of the bus</p>
          {labelled.flat().map((cell) => {
            const label =
              cell.type === 'SEAT'
                ? (cell.seatLabel ?? '')
                : cell.type === 'DOOR' && cell.isEmergencyExit
                  ? 'Exit'
                  : (CELL_TEXT[cell.type] ?? '');
            const aria = `Row ${cell.row + 1}, column ${cell.col + 1}: ${
              cell.type === 'SEAT'
                ? `seat ${cell.seatLabel}${cell.isWindow ? ', window' : ''}`
                : cell.type.toLowerCase()
            }${cell.isEmergencyExit ? ', emergency exit' : ''}`;
            return (
              <button
                key={`${cell.row}-${cell.col}`}
                type="button"
                aria-label={aria}
                disabled={readOnly}
                onClick={() => onChange(setCell(grid, cell.row, cell.col, tool))}
                className={cn(
                  'flex h-12 w-[3.25rem] items-center justify-center rounded-md border-2 text-xs font-semibold',
                  CELL_STYLE[cell.type],
                  cell.isEmergencyExit && 'ring-2 ring-red-700',
                  readOnly && 'cursor-default',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Front of the bus (top). Emergency exits have a red outline.
        </p>
      </div>
    </div>
  );
}
