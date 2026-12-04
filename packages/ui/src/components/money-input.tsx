'use client';
import * as React from 'react';
import { cn } from '../lib/cn';
import { formatKwachaInput, parseKwachaInput } from '../lib/money-input';
import { Input } from './form-controls';

export interface MoneyInputProps {
  id?: string;
  valueMinor: number | null;
  onChangeMinor: (minor: number | null) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
  name?: string;
  onBlur?: () => void;
}

/**
 * Kwacha amount input. Shows "K" as a prefix, accepts up to two decimals and reports integer
 * ngwee. Invalid text is kept in the field (so the user can fix it) and reported as null.
 */
export function MoneyInput({
  id,
  valueMinor,
  onChangeMinor,
  disabled,
  placeholder = '0.00',
  className,
  name,
  onBlur,
  ...aria
}: MoneyInputProps) {
  const [text, setText] = React.useState(() => formatKwachaInput(valueMinor));
  const [invalid, setInvalid] = React.useState(false);

  // Keep the field in sync when the value changes from outside (e.g. a reset).
  React.useEffect(() => {
    setText((current) => {
      try {
        return parseKwachaInput(current) === (valueMinor ?? undefined)
          ? current
          : formatKwachaInput(valueMinor);
      } catch {
        return formatKwachaInput(valueMinor);
      }
    });
  }, [valueMinor]);

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-navy-700"
      >
        K
      </span>
      <Input
        {...aria}
        id={id}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        className={cn('pl-7 tabular-nums', className)}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={aria['aria-invalid'] ?? (invalid || undefined)}
        onBlur={onBlur}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          try {
            const minor = parseKwachaInput(next);
            setInvalid(false);
            onChangeMinor(minor ?? null);
          } catch {
            setInvalid(true);
            onChangeMinor(null);
          }
        }}
      />
    </div>
  );
}
