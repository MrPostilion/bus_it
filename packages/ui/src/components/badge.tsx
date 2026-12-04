import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/cn';

export const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
  {
    variants: {
      tone: {
        neutral: 'border-navy-200 bg-navy-50 text-navy-800',
        success: 'border-leaf-200 bg-leaf-50 text-leaf-800',
        warning: 'border-amber-300 bg-amber-50 text-amber-900',
        danger: 'border-red-200 bg-red-50 text-red-800',
        info: 'border-navy-300 bg-navy-100 text-navy-900',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
