import { describe, expect, it } from 'vitest';
import { A4_HEIGHT, A4_WIDTH, isPdf, renderPdf } from '../src/pdf.js';

const decode = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => String.fromCharCode(b)).join('');

describe('renderPdf', () => {
  it('produces a well-formed single-page PDF', () => {
    const bytes = renderPdf({ lines: [{ text: 'Bus-It ticket', x: 40, y: 800, size: 18 }] });
    expect(isPdf(bytes)).toBe(true);
    const text = decode(bytes);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain(`/MediaBox [0 0 ${A4_WIDTH} ${A4_HEIGHT}]`);
    expect(text).toContain('(Bus-It ticket) Tj');
    expect(text).toContain('startxref');
  });

  it('is deterministic for the same spec', () => {
    const spec = { lines: [{ text: 'Same', x: 10, y: 10 }] };
    expect(Array.from(renderPdf(spec))).toEqual(Array.from(renderPdf(spec)));
  });

  it('escapes parentheses and backslashes and replaces unsupported glyphs', () => {
    const text = decode(renderPdf({ lines: [{ text: 'A (B) \\ C — D', x: 1, y: 1 }] }));
    expect(text).toContain('(A \\(B\\) \\\\ C - D) Tj');
  });

  it('draws filled rectangles before text', () => {
    const text = decode(
      renderPdf({
        rects: [{ x: 0, y: 700, width: 100, height: 20, grey: 0.5 }],
        lines: [{ text: 'Header', x: 5, y: 705, bold: true }],
      }),
    );
    expect(text).toContain('0.5 0.5 0.5 rg');
    expect(text).toContain('0 700 100 20 re');
    expect(text.indexOf(' re')).toBeLessThan(text.indexOf('(Header) Tj'));
    expect(text).toContain('/F2 11 Tf');
  });

  it('rejects a truncated buffer in isPdf', () => {
    expect(isPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(false);
  });
});
