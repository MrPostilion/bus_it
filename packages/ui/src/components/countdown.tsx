'use client';
import * as React from 'react';
import { cn } from '../lib/cn';
import { formatInstant, toDate, type InstantLike } from './time';

export interface CountdownState {
  msLeft: number;
  expired: boolean;
  /** mm:ss, or h:mm:ss past an hour. */
  label: string;
}

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Ticks once a second until `target` passes. Safe during SSR (starts at 0 and fills in). */
export function useCountdown(target: InstantLike): CountdownState {
  const targetMs = React.useMemo(() => toDate(target)?.getTime() ?? 0, [target]);
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!targetMs) return;
    setNow(Date.now());
    const id = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= targetMs) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [targetMs]);

  const msLeft = targetMs ? Math.max(0, targetMs - now) : 0;
  return { msLeft, expired: targetMs > 0 && msLeft === 0, label: formatRemaining(msLeft) };
}

export interface CountdownProps {
  target: InstantLike;
  /** Prefix read out with the time, e.g. "Hold expires in". */
  label?: string;
  onExpire?: () => void;
  className?: string;
  /** Announce the remaining time to assistive tech (default false: it would be very chatty). */
  announce?: boolean;
}

/**
 * Visible countdown to an instant (hold expiry). Uses `role="timer"`; the absolute expiry time is
 * always available as text so the value is not conveyed by the ticking number alone.
 */
export function Countdown({
  target,
  label = 'Time left',
  onExpire,
  className,
  announce = false,
}: CountdownProps) {
  const { msLeft, expired, label: remaining } = useCountdown(target);
  const fired = React.useRef(false);

  React.useEffect(() => {
    if (!expired || fired.current) return;
    fired.current = true;
    onExpire?.();
  }, [expired, onExpire]);

  const urgent = !expired && msLeft <= 60_000;
  return (
    <span
      className={cn(
        'inline-flex flex-wrap items-baseline gap-1.5 text-sm',
        urgent ? 'font-semibold text-red-800' : 'text-navy-900',
        className,
      )}
    >
      <span>{label}</span>
      <span
        role="timer"
        aria-live={announce ? 'polite' : 'off'}
        className="rounded bg-navy-100 px-1.5 py-0.5 font-mono text-sm tabular-nums text-navy-900"
      >
        {expired ? 'expired' : remaining}
      </span>
      <span className="text-xs text-muted-foreground">(until {formatInstant(target)})</span>
    </span>
  );
}
