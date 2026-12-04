import { describe, expect, it } from 'vitest';
import { MoneyError } from '@bus-it/shared';
import { formatKwachaInput, kwachaSetValueAs, parseKwachaInput } from '../src/lib/money-input';

describe('parseKwachaInput', () => {
  it('parses whole and decimal Kwacha into ngwee', () => {
    expect(parseKwachaInput('250')).toBe(25000);
    expect(parseKwachaInput('250.5')).toBe(25050);
    expect(parseKwachaInput('250.50')).toBe(25050);
    expect(parseKwachaInput('1,250.00')).toBe(125000);
    expect(parseKwachaInput('K75.05')).toBe(7505);
    expect(parseKwachaInput('0.01')).toBe(1);
  });

  it('treats blank input as missing', () => {
    expect(parseKwachaInput('')).toBeUndefined();
    expect(parseKwachaInput('   ')).toBeUndefined();
    expect(parseKwachaInput(null)).toBeUndefined();
    expect(parseKwachaInput(undefined)).toBeUndefined();
  });

  it('rejects more than two decimals and non-numeric text', () => {
    expect(() => parseKwachaInput('10.005')).toThrow(MoneyError);
    expect(() => parseKwachaInput('abc')).toThrow(MoneyError);
    expect(() => parseKwachaInput('10.5.5')).toThrow(MoneyError);
  });

  it('never loses precision on large amounts', () => {
    expect(parseKwachaInput('999999999.99')).toBe(99999999999);
  });
});

describe('formatKwachaInput', () => {
  it('renders ngwee as a plain decimal string', () => {
    expect(formatKwachaInput(25050)).toBe('250.50');
    expect(formatKwachaInput(1)).toBe('0.01');
    expect(formatKwachaInput(0)).toBe('0.00');
    expect(formatKwachaInput(null)).toBe('');
    expect(formatKwachaInput(undefined)).toBe('');
  });
});

describe('kwachaSetValueAs', () => {
  it('returns ngwee for valid input and NaN for invalid input', () => {
    expect(kwachaSetValueAs('12.34')).toBe(1234);
    expect(kwachaSetValueAs('')).toBeUndefined();
    expect(Number.isNaN(kwachaSetValueAs('nope'))).toBe(true);
  });
});
