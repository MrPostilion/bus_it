'use client';
import * as React from 'react';
import { cn } from '../lib/cn';

/**
 * Small hand-rolled SVG charts (no chart dependency). Every chart carries a text alternative:
 * `role="img"` plus an `aria-label` that states the series, and a visually hidden table of the
 * underlying values so the numbers are available to screen readers and to tests.
 */

export interface ChartPoint {
  label: string;
  value: number;
}

function HiddenTable({ points, caption }: { points: readonly ChartPoint[]; caption: string }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Label</th>
          <th scope="col">Value</th>
        </tr>
      </thead>
      <tbody>
        {points.map((p) => (
          <tr key={p.label}>
            <th scope="row">{p.label}</th>
            <td>{p.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const niceMax = (max: number): number => {
  if (max <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const scaled = max / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
};

export interface LineChartProps {
  points: readonly ChartPoint[];
  height?: number;
  /** Formats a value for the aria-label and the hidden table. */
  format?: (value: number) => string;
  label: string;
  className?: string;
}

/** Smooth-ish area line chart with a baseline and x labels. */
export function LineChart({ points, height = 180, format, label, className }: LineChartProps) {
  const fmt = format ?? ((v: number) => String(v));
  const width = 640;
  const padX = 8;
  const padTop = 12;
  const padBottom = 26;
  const plotH = height - padTop - padBottom;
  const max = niceMax(Math.max(...points.map((p) => p.value), 0));
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;
  const x = (i: number) => padX + i * stepX;
  const y = (v: number) => padTop + plotH - (v / max) * plotH;

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p.value)}`).join(' ');
  const area = `${line} L${x(points.length - 1)},${padTop + plotH} L${x(0)},${padTop + plotH} Z`;

  return (
    <figure className={cn('flex flex-col gap-2', className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label}: ${points.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}`}
        className="h-auto w-full"
        preserveAspectRatio="none"
      >
        {[0, 0.5, 1].map((t) => (
          <line
            key={t}
            x1={padX}
            x2={width - padX}
            y1={padTop + plotH * t}
            y2={padTop + plotH * t}
            className="stroke-navy-100"
            strokeWidth={1}
          />
        ))}
        <path d={area} className="fill-leaf-100" />
        <path d={line} className="stroke-leaf-700" strokeWidth={2.5} fill="none" />
        {points.map((p, i) => (
          <circle key={p.label} cx={x(i)} cy={y(p.value)} r={3} className="fill-leaf-700" />
        ))}
        {points.map((p, i) => (
          <text
            key={`lbl-${p.label}`}
            x={x(i)}
            y={height - 8}
            textAnchor="middle"
            className="fill-navy-500 text-[11px]"
          >
            {p.label}
          </text>
        ))}
      </svg>
      <HiddenTable points={points} caption={label} />
    </figure>
  );
}

export interface BarChartProps {
  points: readonly ChartPoint[];
  height?: number;
  format?: (value: number) => string;
  label: string;
  className?: string;
}

/** Vertical bars with rounded tops and x labels. */
export function BarChart({ points, height = 180, format, label, className }: BarChartProps) {
  const fmt = format ?? ((v: number) => String(v));
  const width = 640;
  const padX = 8;
  const padTop = 12;
  const padBottom = 26;
  const plotH = height - padTop - padBottom;
  const max = niceMax(Math.max(...points.map((p) => p.value), 0));
  const slot = points.length > 0 ? (width - padX * 2) / points.length : 0;
  const barW = Math.max(6, slot * 0.55);

  return (
    <figure className={cn('flex flex-col gap-2', className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label}: ${points.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}`}
        className="h-auto w-full"
        preserveAspectRatio="none"
      >
        <line
          x1={padX}
          x2={width - padX}
          y1={padTop + plotH}
          y2={padTop + plotH}
          className="stroke-navy-200"
          strokeWidth={1}
        />
        {points.map((p, i) => {
          const h = max === 0 ? 0 : (p.value / max) * plotH;
          const cx = padX + slot * i + slot / 2;
          return (
            <g key={p.label}>
              <rect
                x={cx - barW / 2}
                y={padTop + plotH - h}
                width={barW}
                height={Math.max(h, 1)}
                rx={3}
                className="fill-navy-700"
              />
              <text x={cx} y={height - 8} textAnchor="middle" className="fill-navy-500 text-[11px]">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      <HiddenTable points={points} caption={label} />
    </figure>
  );
}

export interface DonutChartProps {
  /** 0-100. Clamped for drawing; the label shows the exact value. */
  percent: number;
  label: string;
  caption?: string;
  size?: number;
  className?: string;
}

/** Single-value progress ring. Colour is paired with the numeric label, never used alone. */
export function DonutChart({ percent, label, caption, size = 140, className }: DonutChartProps) {
  const clamped = Math.min(100, Math.max(0, percent));
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (clamped / 100) * c;
  return (
    <figure
      className={cn('flex flex-col items-center gap-1', className)}
      role="img"
      aria-label={`${label}: ${percent}%`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="stroke-navy-100"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className="stroke-leaf-700"
        />
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-navy-900 text-xl font-bold"
        >
          {percent}%
        </text>
      </svg>
      <figcaption className="text-center text-xs text-muted-foreground">
        {caption ?? label}
      </figcaption>
    </figure>
  );
}
