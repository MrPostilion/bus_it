import { describe, expect, it } from 'vitest';
import {
  addMinor,
  allocateProRata,
  applyBasisPoints,
  calculateCommission,
  formatZmw,
  MoneyError,
  multiplyMinor,
  subtractMinor,
  toMajorString,
  toMinor,
} from '../src/money.js';

describe('toMinor', () => {
  it.each([
    ['250', 25000],
    ['250.5', 25050],
    ['250.50', 25050],
    ['0.01', 1],
    ['1,250.00', 125000],
    ['K7.50', 750],
    ['-3.25', -325],
  ])('parses %s', (input, expected) => {
    expect(toMinor(input)).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '1.2.3', '12,34.5x', 'NaN'])('rejects %s', (input) => {
    expect(() => toMinor(input)).toThrow(MoneyError);
  });

  it('avoids floating point error (0.1 + 0.2 class bugs)', () => {
    expect(toMinor('0.10') + toMinor('0.20')).toBe(30);
  });
});

describe('formatting', () => {
  it('formats ZMW for display', () => {
    expect(formatZmw(25000)).toBe('K250.00');
    expect(formatZmw(125000)).toBe('K1,250.00');
    expect(formatZmw(123456789)).toBe('K1,234,567.89');
    expect(formatZmw(5)).toBe('K0.05');
    expect(formatZmw(-750)).toBe('-K7.50');
    expect(formatZmw(0)).toBe('K0.00');
  });
  it('round-trips major strings', () => {
    expect(toMajorString(25050)).toBe('250.50');
    expect(toMinor(toMajorString(987654321))).toBe(987654321);
  });
  it('rejects non-integers', () => {
    expect(() => formatZmw(1.5)).toThrow(MoneyError);
  });
});

describe('arithmetic', () => {
  it('adds, subtracts and multiplies integers only', () => {
    expect(addMinor(100, 250, 5)).toBe(355);
    expect(subtractMinor(100, 250)).toBe(-150);
    expect(multiplyMinor(25000, 3)).toBe(75000);
    expect(() => addMinor(0.5)).toThrow(MoneyError);
    expect(() => multiplyMinor(100, 1.5)).toThrow(MoneyError);
  });
});

describe('applyBasisPoints', () => {
  it('computes 3% of K250 as K7.50', () => {
    expect(applyBasisPoints(25000, 300)).toBe(750);
  });
  it('rounds half up to the ngwee', () => {
    expect(applyBasisPoints(50, 100)).toBe(1); // 0.5 -> 1
    expect(applyBasisPoints(49, 100)).toBe(0); // 0.49 -> 0
    expect(applyBasisPoints(1650, 250)).toBe(41); // 41.25 -> 41
    expect(applyBasisPoints(1660, 250)).toBe(42); // 41.5 -> 42
  });
  it('validates basis points', () => {
    expect(() => applyBasisPoints(100, -1)).toThrow(MoneyError);
    expect(() => applyBasisPoints(100, 10001)).toThrow(MoneyError);
    expect(() => applyBasisPoints(100, 2.5)).toThrow(MoneyError);
  });
});

describe('calculateCommission', () => {
  it('matches the brief example: K250 at 3% -> K7.50 platform, K242.50 operator', () => {
    expect(calculateCommission({ grossMinor: 25000, percentBp: 300 })).toEqual({
      grossMinor: 25000,
      commissionMinor: 750,
      operatorNetMinor: 24250,
    });
  });
  it('adds a fixed fee', () => {
    const r = calculateCommission({ grossMinor: 25000, percentBp: 300, fixedFeeMinor: 500 });
    expect(r.commissionMinor).toBe(1250);
    expect(r.operatorNetMinor).toBe(23750);
  });
  it('honours exemptions', () => {
    expect(
      calculateCommission({ grossMinor: 25000, percentBp: 300, exempt: true }).commissionMinor,
    ).toBe(0);
  });
  it('caps commission at gross', () => {
    const r = calculateCommission({ grossMinor: 300, percentBp: 1000, fixedFeeMinor: 1000 });
    expect(r.commissionMinor).toBe(300);
    expect(r.operatorNetMinor).toBe(0);
  });
  it('always sums to gross', () => {
    for (let g = 0; g < 5000; g += 37) {
      const r = calculateCommission({ grossMinor: g, percentBp: 275, fixedFeeMinor: 3 });
      expect(r.commissionMinor + r.operatorNetMinor).toBe(g);
    }
  });
});

describe('allocateProRata', () => {
  it('splits exactly and deterministically', () => {
    expect(allocateProRata(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProRata(750, [25000, 25000])).toEqual([375, 375]);
    expect(allocateProRata(1, [1, 1])).toEqual([1, 0]);
  });
  it('always sums to the total', () => {
    const parts = allocateProRata(99_999, [3, 7, 11, 13]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(99_999);
  });
  it('rejects bad weights', () => {
    expect(() => allocateProRata(10, [])).toThrow(MoneyError);
    expect(() => allocateProRata(10, [0, 0])).toThrow(MoneyError);
    expect(() => allocateProRata(10, [-1, 2])).toThrow(MoneyError);
  });
});
