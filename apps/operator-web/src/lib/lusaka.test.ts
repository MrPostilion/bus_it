import { describe, expect, it } from 'vitest';
import {
  addDays,
  combineLusakaDateTime,
  dateRange,
  lusakaDateInput,
  lusakaTimeInput,
  lusakaToday,
} from './lusaka';

describe('combineLusakaDateTime', () => {
  it('builds an ISO instant with the +02:00 offset', () => {
    expect(combineLusakaDateTime('2026-12-11', '06:30')).toBe('2026-12-11T06:30:00+02:00');
    expect(combineLusakaDateTime('2026-01-01', '00:00')).toBe('2026-01-01T00:00:00+02:00');
    expect(combineLusakaDateTime('2026-12-31', '23:59')).toBe('2026-12-31T23:59:00+02:00');
  });

  it('rejects malformed input', () => {
    expect(() => combineLusakaDateTime('11/12/2026', '06:30')).toThrow();
    expect(() => combineLusakaDateTime('2026-12-11', '6:30')).toThrow();
    expect(() => combineLusakaDateTime('2026-12-11', '24:00')).toThrow();
  });
});

describe('lusaka input values', () => {
  it('renders date and time in Lusaka time, not UTC', () => {
    // 2026-12-11T04:30:00Z is 06:30 in Lusaka.
    const instant = new Date('2026-12-11T04:30:00Z');
    expect(lusakaDateInput(instant)).toBe('2026-12-11');
    expect(lusakaTimeInput(instant)).toBe('06:30');
  });

  it('rolls the date over at Lusaka midnight', () => {
    // 2026-12-10T22:30:00Z is 00:30 on 11 Dec in Lusaka.
    const instant = new Date('2026-12-10T22:30:00Z');
    expect(lusakaDateInput(instant)).toBe('2026-12-11');
    expect(lusakaTimeInput(instant)).toBe('00:30');
  });

  it('formats today as a YYYY-MM-DD key', () => {
    expect(lusakaToday(new Date('2026-12-04T12:00:00Z'))).toBe('2026-12-04');
  });
});

describe('date helpers', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-12-11', -1)).toBe('2026-12-10');
  });

  it('caps the bulk range at 31 dates', () => {
    expect(dateRange('2026-12-01', 3)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(dateRange('2026-12-01', 99)).toHaveLength(31);
    expect(dateRange('2026-12-01', 0)).toHaveLength(1);
  });
});
