'use client';
import * as React from 'react';
import { Armchair, Ban, Check, Clock } from 'lucide-react';
import type { SeatStatus } from '@bus-it/shared';
import { cn } from '../lib/cn';
import { formatInstant, type InstantLike } from './time';

export interface SeatMapSeat {
  seatLabel: string;
  row: number;
  col: number;
  deck?: number;
  status: SeatStatus;
  /** Shown in the accessible name of a HELD seat, e.g. "held until Fri 11 Dec 2026, 06:30". */
  holdExpiresAt?: InstantLike;
  blockedReason?: string | null;
}

export interface SeatMapProps {
  seats: readonly SeatMapSeat[];
  /** Grid width; defaults to the highest column index + 1. */
  columns?: number;
  selected?: readonly string[];
  onToggle?: (seatLabel: string) => void;
  /** Statuses the user may pick. Defaults to AVAILABLE only. */
  selectableStatuses?: readonly SeatStatus[];
  maxSelectable?: number;
  /** Accessible name for the whole map, e.g. "Seat map for Lusaka to Ndola". */
  label?: string;
  showLegend?: boolean;
  className?: string;
  busy?: boolean;
}

interface StatusMeta {
  text: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
  className: string;
}

/**
 * Status styling. Colour is never the only signal: every seat shows its label plus an icon and
 * a visually hidden status word, and the legend repeats the mapping in text.
 */
const STATUS_META: Readonly<Record<SeatStatus, StatusMeta>> = {
  AVAILABLE: {
    text: 'Available',
    icon: Armchair,
    className: 'border-navy-300 bg-white text-navy-900 hover:border-navy-700',
  },
  HELD: {
    text: 'On hold',
    icon: Clock,
    className: 'border-amber-400 bg-amber-50 text-amber-900',
  },
  BOOKED: {
    text: 'Sold',
    icon: Check,
    className: 'border-navy-700 bg-navy-700 text-white',
  },
  BLOCKED: {
    text: 'Blocked',
    icon: Ban,
    className: 'border-red-300 bg-red-50 text-red-800',
  },
};

const SELECTED_CLASS = 'border-leaf-700 bg-leaf-700 text-white ring-2 ring-leaf-700 ring-offset-1';

function seatDescription(seat: SeatMapSeat): string {
  const meta = STATUS_META[seat.status];
  if (seat.status === 'HELD' && seat.holdExpiresAt) {
    return `${meta.text} until ${formatInstant(seat.holdExpiresAt)}`;
  }
  if (seat.status === 'BLOCKED' && seat.blockedReason) {
    return `${meta.text}: ${seat.blockedReason}`;
  }
  return meta.text;
}

/**
 * Accessible seat map. Seats are buttons in a grid: Tab reaches the map, arrow keys move between
 * seats, Space/Enter selects. Unavailable seats stay focusable (`aria-disabled`) so screen reader
 * users can hear why they cannot be picked.
 */
export function SeatMap({
  seats,
  columns,
  selected = [],
  onToggle,
  selectableStatuses = ['AVAILABLE'],
  maxSelectable,
  label = 'Seat map',
  showLegend = true,
  className,
  busy = false,
}: SeatMapProps) {
  const refs = React.useRef(new Map<string, HTMLButtonElement>());
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  const decks = React.useMemo(() => {
    const map = new Map<number, SeatMapSeat[]>();
    for (const seat of seats) {
      const deck = seat.deck ?? 0;
      const list = map.get(deck) ?? [];
      list.push(seat);
      map.set(deck, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [seats]);

  const atLimit = maxSelectable !== undefined && selected.length >= maxSelectable;

  const move = (event: React.KeyboardEvent<HTMLDivElement>, seat: SeatMapSeat) => {
    const delta: Record<string, [number, number]> = {
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1],
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
    };
    const step = delta[event.key];
    if (!step) return;
    event.preventDefault();
    const deck = seat.deck ?? 0;
    const candidates = (decks.find(([d]) => d === deck)?.[1] ?? []).filter((s) => s !== seat);
    const [dRow, dCol] = step;
    const scored = candidates
      .map((s) => {
        const rowDelta = (s.row - seat.row) * dRow;
        const colDelta = (s.col - seat.col) * dCol;
        // Only seats in the direction of travel; prefer the nearest, then the closest cross-axis.
        if (rowDelta < 0 || colDelta < 0) return null;
        if (rowDelta === 0 && colDelta === 0) return null;
        const along = dRow !== 0 ? rowDelta : colDelta;
        const across = dRow !== 0 ? Math.abs(s.col - seat.col) : Math.abs(s.row - seat.row);
        return { seat: s, score: along * 100 + across };
      })
      .filter((x): x is { seat: SeatMapSeat; score: number } => x !== null)
      .sort((a, b) => a.score - b.score);
    const next = scored[0]?.seat;
    if (next) refs.current.get(next.seatLabel)?.focus();
  };

  if (seats.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border bg-white p-6 text-center text-sm text-muted-foreground">
        No seats to show yet.
      </p>
    );
  }

  return (
    <div className={cn('flex flex-col gap-4', className)} aria-busy={busy || undefined}>
      <div className="flex flex-col gap-4">
        {decks.map(([deck, deckSeats]) => {
          const colCount = columns ?? Math.max(...deckSeats.map((s) => s.col), 0) + 1;
          const rows = [...new Set(deckSeats.map((s) => s.row))].sort((a, b) => a - b);
          const byCell = new Map(deckSeats.map((s) => [`${s.row}:${s.col}`, s]));
          return (
            <section key={deck} aria-label={decks.length > 1 ? `Deck ${deck + 1}` : label}>
              {decks.length > 1 ? (
                <h3 className="mb-2 text-sm font-semibold text-navy-900">Deck {deck + 1}</h3>
              ) : null}
              <div
                role="group"
                aria-label={decks.length > 1 ? `${label}, deck ${deck + 1}` : label}
                className="inline-grid gap-1.5 rounded-lg border border-border bg-navy-50 p-3"
                style={{ gridTemplateColumns: `repeat(${colCount}, minmax(2.75rem, 1fr))` }}
                onKeyDown={(event) => {
                  const target = event.target as HTMLElement;
                  const seatLabel = target.dataset.seat;
                  if (!seatLabel) return;
                  const seat = deckSeats.find((s) => s.seatLabel === seatLabel);
                  if (seat) move(event, seat);
                }}
              >
                {rows.flatMap((row) =>
                  Array.from({ length: colCount }, (_, col) => {
                    const seat = byCell.get(`${row}:${col}`);
                    if (!seat) {
                      return (
                        <span
                          key={`${row}:${col}`}
                          aria-hidden="true"
                          className="h-11 rounded-md"
                        />
                      );
                    }
                    const meta = STATUS_META[seat.status];
                    const Icon = meta.icon;
                    const isSelected = selectedSet.has(seat.seatLabel);
                    const selectable =
                      !!onToggle &&
                      selectableStatuses.includes(seat.status) &&
                      (isSelected || !atLimit);
                    return (
                      <button
                        key={seat.seatLabel}
                        ref={(el) => {
                          if (el) refs.current.set(seat.seatLabel, el);
                          else refs.current.delete(seat.seatLabel);
                        }}
                        type="button"
                        data-seat={seat.seatLabel}
                        aria-pressed={isSelected}
                        aria-disabled={selectable ? undefined : true}
                        aria-label={`Seat ${seat.seatLabel}, ${seatDescription(seat)}${
                          isSelected ? ', selected' : ''
                        }`}
                        title={`Seat ${seat.seatLabel}: ${seatDescription(seat)}`}
                        onClick={() => {
                          if (selectable) onToggle?.(seat.seatLabel);
                        }}
                        className={cn(
                          'flex h-11 flex-col items-center justify-center gap-0.5 rounded-md border text-xs font-semibold tabular-nums transition-colors',
                          meta.className,
                          isSelected && SELECTED_CLASS,
                          !selectable && onToggle ? 'cursor-not-allowed opacity-80' : '',
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        {seat.seatLabel}
                      </button>
                    );
                  }),
                )}
              </div>
            </section>
          );
        })}
      </div>
      {showLegend ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-navy-900">
          {(Object.keys(STATUS_META) as SeatStatus[]).map((status) => {
            const meta = STATUS_META[status];
            const Icon = meta.icon;
            return (
              <li key={status} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex h-5 w-5 items-center justify-center rounded border',
                    meta.className,
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                </span>
                {meta.text}
              </li>
            );
          })}
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex h-5 w-5 items-center justify-center rounded border',
                SELECTED_CLASS,
              )}
            >
              <Check className="h-3 w-3" aria-hidden="true" />
            </span>
            Selected
          </li>
        </ul>
      ) : null}
    </div>
  );
}
