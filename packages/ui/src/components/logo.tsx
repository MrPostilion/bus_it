import * as React from 'react';
import { BRAND } from '@bus-it/shared';
import { cn } from '../lib/cn';

/**
 * The official logo is a raster on a black background, so it is always shown on a black tile
 * (never directly on navy or white, where its navy "bus" text would lose contrast).
 * A vector (SVG) version is needed for favicons and print on white (ADR 0018 open question).
 */
export function Logo({
  src = '/brand/bus-it-logo.png',
  appName = BRAND.name,
  height = 40,
  className,
}: {
  src?: string;
  appName?: string;
  height?: number;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex items-center rounded-md bg-brand-dark', className)}>
      <img src={src} alt={`${appName} logo`} style={{ height }} className="w-auto rounded-md" />
    </span>
  );
}
