import { describe, expect, it } from 'vitest';
import { normaliseZambianPhone } from '../src/phone-auth';

describe('normaliseZambianPhone', () => {
  it('accepts local, national and international formats', () => {
    expect(normaliseZambianPhone('0971234567')).toBe('+260971234567');
    expect(normaliseZambianPhone('971234567')).toBe('+260971234567');
    expect(normaliseZambianPhone('260971234567')).toBe('+260971234567');
    expect(normaliseZambianPhone('+260 971 234 567')).toBe('+260971234567');
    expect(normaliseZambianPhone('0961234567')).toBe('+260961234567');
    expect(normaliseZambianPhone('0771234567')).toBe('+260771234567');
  });

  it('rejects numbers that are not Zambian mobiles', () => {
    expect(normaliseZambianPhone('')).toBeNull();
    expect(normaliseZambianPhone('0123456789')).toBeNull();
    expect(normaliseZambianPhone('+260211234567')).toBeNull();
    expect(normaliseZambianPhone('09712345')).toBeNull();
    expect(normaliseZambianPhone('09712345678')).toBeNull();
  });
});
