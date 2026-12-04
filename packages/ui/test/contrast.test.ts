import { describe, expect, it } from 'vitest';
import { BRAND } from '@bus-it/shared';
import preset, { leafScale, navyScale, semantic } from '../tailwind-preset.mjs';

const presetColours = (preset.theme as { extend: { colors: Record<string, { DEFAULT?: string }> } })
  .extend.colors;

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const AA = 4.5;

describe('brand tokens meet WCAG AA', () => {
  const { navy, green, white, black } = BRAND.colours;
  it('uses the shared brand tokens', () => {
    expect(presetColours.navy?.DEFAULT).toBe(navy);
  });
  it('white on navy (primary buttons, sidebar)', () => {
    expect(contrast(white, navy)).toBeGreaterThanOrEqual(AA);
  });
  it('navy on white', () => {
    expect(contrast(navy, white)).toBeGreaterThanOrEqual(AA);
  });
  it('accent (darkened green) with white text', () => {
    expect(contrast(semantic.accent.DEFAULT, white)).toBeGreaterThanOrEqual(AA);
    expect(contrast(semantic.accent.DEFAULT, semantic.muted.DEFAULT)).toBeGreaterThanOrEqual(AA);
  });
  it('raw brand green is acceptable on dark surfaces', () => {
    expect(contrast(green, black)).toBeGreaterThanOrEqual(AA);
    expect(contrast(green, navy)).toBeGreaterThanOrEqual(AA);
  });
  it('documents that navy on black fails (never use it)', () => {
    expect(contrast(navy, black)).toBeLessThan(AA);
  });
  it('muted text on white and on muted background', () => {
    expect(contrast(semantic.muted.foreground, white)).toBeGreaterThanOrEqual(AA);
    expect(contrast(semantic.muted.foreground, semantic.muted.DEFAULT)).toBeGreaterThanOrEqual(AA);
  });
  it('body text on white', () => {
    expect(contrast(semantic.foreground, white)).toBeGreaterThanOrEqual(AA);
  });
  it('status badge pairs (leaf-50/leaf-800, navy-50/navy-800)', () => {
    expect(contrast(leafScale[50], leafScale[800])).toBeGreaterThanOrEqual(AA);
    expect(contrast(navyScale[50], navyScale[800])).toBeGreaterThanOrEqual(AA);
  });
  it('sidebar link text (white/navy-100) on navy-800', () => {
    expect(contrast(navyScale[100], navyScale[800])).toBeGreaterThanOrEqual(AA);
  });
  it('focus ring has >= 3:1 against white', () => {
    expect(contrast(semantic.ring, white)).toBeGreaterThanOrEqual(3);
  });
});
