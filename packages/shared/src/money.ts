/**
 * Money helpers. All amounts are integer minor units (ngwee for ZMW; 100 ngwee = K1).
 * Never use floating point for money. Field names end in `Minor` (e.g. `amountMinor`).
 */

export const DEFAULT_CURRENCY = 'ZMW' as const;
export type CurrencyCode = 'ZMW';
export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = ['ZMW'];
export const MINOR_UNITS_PER_MAJOR = 100;
/** One basis point = 0.01 %. 300 bp = 3 %. */
export const BASIS_POINTS_PER_UNIT = 10_000;

export interface Money {
  amountMinor: number;
  currency: CurrencyCode;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function isValidMinor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Throws unless `value` is a safe integer (and non-negative unless allowNegative). */
export function assertMinor(value: number, opts: { allowNegative?: boolean } = {}): number {
  if (!isValidMinor(value)) throw new MoneyError(`Amount must be a safe integer, got ${value}`);
  if (!opts.allowNegative && value < 0) throw new MoneyError(`Amount must be >= 0, got ${value}`);
  return value;
}

export function money(amountMinor: number, currency: CurrencyCode = DEFAULT_CURRENCY): Money {
  return { amountMinor: assertMinor(amountMinor, { allowNegative: true }), currency };
}

/**
 * Parses a major-unit decimal string ("250", "250.5", "250.50", "1,250.00", "K250.00")
 * into minor units without floating point. Rejects more than 2 decimal places.
 */
export function toMinor(major: string): number {
  const cleaned = major.trim().replace(/^K/i, '').replace(/,/g, '');
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!m) throw new MoneyError(`Invalid money amount: "${major}"`);
  const [, sign, whole = '0', frac = ''] = m;
  const minor = Number(whole) * MINOR_UNITS_PER_MAJOR + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw new MoneyError(`Amount out of range: "${major}"`);
  return sign ? -minor : minor;
}

/** Minor units to a plain decimal string, e.g. 25050 -> "250.50". */
export function toMajorString(minor: number): string {
  assertMinor(minor, { allowNegative: true });
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / MINOR_UNITS_PER_MAJOR);
  const frac = abs % MINOR_UNITS_PER_MAJOR;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}

/** Display format for Zambia, e.g. 125000 -> "K1,250.00", -750 -> "-K7.50". */
export function formatZmw(minor: number): string {
  const s = toMajorString(minor);
  const negative = s.startsWith('-');
  const [whole = '0', frac = '00'] = (negative ? s.slice(1) : s).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}K${grouped}.${frac}`;
}

export function addMinor(...amounts: number[]): number {
  let total = 0;
  for (const a of amounts) total += assertMinor(a, { allowNegative: true });
  return assertMinor(total, { allowNegative: true });
}

export function subtractMinor(a: number, b: number): number {
  return assertMinor(
    assertMinor(a, { allowNegative: true }) - assertMinor(b, { allowNegative: true }),
    { allowNegative: true },
  );
}

export function multiplyMinor(amountMinor: number, quantity: number): number {
  if (!Number.isSafeInteger(quantity)) throw new MoneyError('Quantity must be an integer');
  return assertMinor(assertMinor(amountMinor, { allowNegative: true }) * quantity, {
    allowNegative: true,
  });
}

/**
 * amount * bp / 10000, rounded half-up (half away from zero) to the nearest ngwee,
 * computed in integer arithmetic. Example: 25000 * 300bp = 750.
 */
export function applyBasisPoints(amountMinor: number, basisPoints: number): number {
  assertMinor(amountMinor);
  if (
    !Number.isSafeInteger(basisPoints) ||
    basisPoints < 0 ||
    basisPoints > BASIS_POINTS_PER_UNIT
  ) {
    throw new MoneyError(`Basis points must be an integer in [0, 10000], got ${basisPoints}`);
  }
  const product = amountMinor * basisPoints;
  if (!Number.isSafeInteger(product)) throw new MoneyError('Amount too large for basis points');
  return Math.floor((product + BASIS_POINTS_PER_UNIT / 2) / BASIS_POINTS_PER_UNIT);
}

export interface CommissionInput {
  /** Fare (or parcel charge) the commission applies to. */
  grossMinor: number;
  /** Percentage commission in basis points (300 = 3 %). */
  percentBp: number;
  /** Fixed platform fee per booking/parcel, in minor units. */
  fixedFeeMinor?: number;
  /** Operator or route exemption: commission is zero. */
  exempt?: boolean;
}

export interface CommissionResult {
  grossMinor: number;
  commissionMinor: number;
  operatorNetMinor: number;
}

/**
 * Commission retained by the platform from the operator's gross. Capped at gross.
 * Brief example: K250.00 at 3 % -> platform K7.50, operator K242.50.
 * Provider charges and refunds are recorded as separate ledger entries, not netted here.
 */
export function calculateCommission(input: CommissionInput): CommissionResult {
  const gross = assertMinor(input.grossMinor);
  if (input.exempt) return { grossMinor: gross, commissionMinor: 0, operatorNetMinor: gross };
  const fixed = assertMinor(input.fixedFeeMinor ?? 0);
  const commission = Math.min(gross, applyBasisPoints(gross, input.percentBp) + fixed);
  return { grossMinor: gross, commissionMinor: commission, operatorNetMinor: gross - commission };
}

/**
 * Splits `totalMinor` across parts proportional to `weights` (largest-remainder method),
 * so the parts always sum exactly to the total. Used to spread booking-level fees or
 * commission across tickets. Ties go to the earlier index.
 */
export function allocateProRata(totalMinor: number, weights: readonly number[]): number[] {
  assertMinor(totalMinor);
  if (weights.length === 0) throw new MoneyError('allocateProRata: no weights');
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0)
      throw new MoneyError('Weights must be non-negative integers');
  }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum === 0) throw new MoneyError('allocateProRata: weights sum to zero');
  const base = weights.map((w) => Math.floor((totalMinor * w) / weightSum));
  const remainders = weights.map((w, i) => ({ i, r: (totalMinor * w) % weightSum }));
  let leftover = totalMinor - base.reduce((a, b) => a + b, 0);
  remainders.sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of remainders) {
    if (leftover <= 0) break;
    base[i] = (base[i] ?? 0) + 1;
    leftover -= 1;
  }
  return base;
}
