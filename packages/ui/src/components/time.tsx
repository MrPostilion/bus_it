import { formatLusaka, formatZmw } from '@bus-it/shared';

/** Anything Firestore returns for an instant: Timestamp, Date, ISO string or millis. */
export type InstantLike =
  Date | string | number | { toDate(): Date } | { toMillis(): number } | null | undefined;

export function toDate(value: InstantLike): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if ('toDate' in value) return value.toDate();
  if ('toMillis' in value) return new Date(value.toMillis());
  return null;
}

/** Display an instant in Africa/Lusaka (CAT). Stored values stay UTC. */
export function formatInstant(value: InstantLike, fallback = '-'): string {
  const d = toDate(value);
  return d ? `${formatLusaka(d)} CAT` : fallback;
}

export function LusakaTime({ value, fallback = '-' }: { value: InstantLike; fallback?: string }) {
  const d = toDate(value);
  if (!d) return <span>{fallback}</span>;
  return <time dateTime={d.toISOString()}>{formatInstant(d)}</time>;
}

/** Money in ngwee rendered as Kwacha, e.g. 125000 -> K1,250.00. */
export function Kwacha({ minor }: { minor: number }) {
  return <span className="tabular-nums">{formatZmw(minor)}</span>;
}
