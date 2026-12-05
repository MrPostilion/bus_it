/**
 * Minimal, dependency-free PDF 1.4 writer.
 *
 * Scope: single-page A4 documents with the base-14 Helvetica font, absolute-positioned text
 * lines and filled rectangles. That is enough for a ticket and a parcel label, and it keeps the
 * functions bundle free of a PDF library. Anything richer (images, embedded fonts, multiple
 * pages) belongs in a real renderer, not here.
 *
 * Coordinates are PDF points (1/72 inch) measured from the bottom-left corner.
 */

export interface PdfTextLine {
  text: string;
  x: number;
  y: number;
  size?: number;
  bold?: boolean;
  /** 0–1 greyscale. */
  grey?: number;
}

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0–1 greyscale. */
  grey?: number;
}

export interface PdfPageSpec {
  lines: readonly PdfTextLine[];
  rects?: readonly PdfRect[];
}

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;

/** Escapes a string for a PDF literal string, dropping characters Helvetica cannot encode. */
function pdfString(text: string): string {
  // WinAnsi-safe subset: printable ASCII plus a few common replacements.
  const safe = text
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E]/g, '?');
  return safe.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function contentStream(spec: PdfPageSpec): string {
  const parts: string[] = [];
  for (const r of spec.rects ?? []) {
    const grey = r.grey ?? 0.9;
    parts.push(`${grey} ${grey} ${grey} rg`, `${r.x} ${r.y} ${r.width} ${r.height} re`, 'f');
  }
  for (const l of spec.lines) {
    const grey = l.grey ?? 0;
    const size = l.size ?? 11;
    const font = l.bold ? '/F2' : '/F1';
    parts.push(
      `${grey} ${grey} ${grey} rg`,
      'BT',
      `${font} ${size} Tf`,
      `${l.x} ${l.y} Td`,
      `(${pdfString(l.text)}) Tj`,
      'ET',
    );
  }
  return parts.join('\n');
}

/**
 * Renders a single-page PDF. Deterministic: the same spec always yields byte-identical output,
 * which keeps tests and content hashes stable.
 */
export function renderPdf(spec: PdfPageSpec): Uint8Array {
  const stream = contentStream(spec);
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH} ${A4_HEIGHT}] ` +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefStart = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    out += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  out +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` + `startxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

/** True when the bytes start with the PDF magic number and end with the EOF marker. */
export function isPdf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  const tail = String.fromCharCode(...bytes.subarray(Math.max(0, bytes.length - 6)));
  return head === '%PDF-' && tail.includes('%%EOF');
}
