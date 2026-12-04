'use client';

import * as React from 'react';
import {
  useForm,
  type FieldValues,
  type Resolver,
  type UseFormProps,
  type UseFormReturn,
} from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { cn } from '../lib/cn';
import { Label } from './form-controls';

/** Recursively turns empty strings into undefined so optional shared-schema fields can be left blank. */
export function stripBlanks(value: unknown): unknown {
  if (value === '') return undefined;
  if (Array.isArray(value)) return value.map(stripBlanks);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, stripBlanks(v)]),
    );
  }
  return value;
}

const REQUIRED_RE = /^Invalid input: expected .*, received undefined$/;

function softenErrors(errors: unknown): void {
  if (!errors || typeof errors !== 'object') return;
  const rec = errors as Record<string, unknown>;
  if (typeof rec.message === 'string' && REQUIRED_RE.test(rec.message)) {
    rec.message = 'This field is required';
  }
  for (const [k, v] of Object.entries(rec)) if (k !== 'ref') softenErrors(v);
}

export interface UseZodFormOptions<S extends z.ZodType<FieldValues, FieldValues>> extends Omit<
  UseFormProps<z.input<S>, unknown, z.output<S>>,
  'resolver'
> {
  /** Treat empty strings as missing (default true): matches how shared schemas model optional fields. */
  blankAsUndefined?: boolean;
}

/**
 * React Hook Form wired to a Zod schema (typically one of the shared callable input schemas
 * or a UI-level form schema). Input type = what the form holds; output = parsed value.
 */
export function useZodForm<S extends z.ZodType<FieldValues, FieldValues>>(
  schema: S,
  { blankAsUndefined = true, ...props }: UseZodFormOptions<S> = {},
): UseFormReturn<z.input<S>, unknown, z.output<S>> {
  const resolver = React.useMemo(() => {
    const effective = blankAsUndefined ? z.preprocess(stripBlanks, schema) : schema;
    const base = zodResolver(effective as never) as unknown as Resolver<FieldValues>;
    const wrapped: Resolver<FieldValues> = async (values, ctx, opts) => {
      const result = await base(values, ctx, opts);
      softenErrors(result.errors);
      return result;
    };
    return wrapped;
  }, [schema, blankAsUndefined]);
  return useForm<z.input<S>, unknown, z.output<S>>({
    resolver: resolver as never,
    mode: 'onBlur',
    ...props,
  });
}

export interface FieldControlProps {
  id: string;
  'aria-invalid': boolean | undefined;
  'aria-describedby': string | undefined;
}

export interface FieldProps {
  label: React.ReactNode;
  error?: string | undefined;
  hint?: React.ReactNode;
  required?: boolean;
  className?: string;
  children: (control: FieldControlProps) => React.ReactNode;
}

/** Label + control + hint + error with correct aria wiring. */
export function Field({ label, error, hint, required, className, children }: FieldProps) {
  const id = React.useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span aria-hidden="true" className="ml-0.5 text-red-700">
            *
          </span>
        ) : null}
      </Label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Flatten react-hook-form errors into a list of messages (for summaries). */
export function formErrorMessages(errors: unknown, prefix = ''): string[] {
  if (!errors || typeof errors !== 'object') return [];
  const out: string[] = [];
  for (const [key, value] of Object.entries(errors as Record<string, unknown>)) {
    if (key === 'ref') continue;
    if (value && typeof value === 'object') {
      const msg = (value as { message?: unknown }).message;
      if (typeof msg === 'string' && msg) out.push(prefix ? `${prefix}${key}: ${msg}` : msg);
      out.push(...formErrorMessages(value, `${prefix}${key}.`));
    }
  }
  return out;
}
