'use client';
import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { cn } from '../lib/cn';

export interface QrCodeProps {
  /** Opaque signed token. Never put PII in here (ADR 0008). */
  value: string;
  size?: number;
  label: string;
  className?: string;
}

/**
 * Renders a QR code for a signed ticket or parcel token. The image is decorative for assistive
 * technology; the `label` carries the meaning and the token is shown as text underneath so a
 * scanner failure can be handled at the counter.
 */
export function QrCode({ value, size = 200, label, className }: QrCodeProps) {
  return (
    <figure className={cn('flex flex-col items-center gap-2', className)}>
      <div className="rounded-lg border border-border bg-white p-3">
        <QRCodeSVG value={value} size={size} level="M" aria-hidden="true" />
      </div>
      <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}
