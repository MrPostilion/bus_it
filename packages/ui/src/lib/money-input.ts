/**
 * Kwacha <-> ngwee helpers for form inputs. Money is always stored as integer minor units;
 * these helpers only convert what the user types. No floating point maths, no `toFixed`.
 */
import { MoneyError, toMajorString, toMinor } from '@bus-it/shared';

/**
 * Parses a Kwacha amount typed by a user ("250", "250.50", "K1,250.00") into integer ngwee.
 * Blank input returns undefined so optional fields can be left empty. Throws MoneyError on
 * anything that is not a valid amount with at most two decimals.
 */
export function parseKwachaInput(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new MoneyError('Invalid money amount');
    return toMinor(value.toFixed(2));
  }
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  return toMinor(trimmed);
}

/** ngwee -> the plain decimal string an input shows ("250.50"). Blank for null/undefined. */
export function formatKwachaInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  return toMajorString(minor);
}

/** react-hook-form `setValueAs` that turns the typed Kwacha string into ngwee (NaN when invalid). */
export function kwachaSetValueAs(value: unknown): number | undefined {
  try {
    return parseKwachaInput(value as string);
  } catch {
    return Number.NaN;
  }
}
