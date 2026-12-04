import * as React from 'react';
import { cn } from '../lib/cn';
import { Card, CardContent } from './card';
import { Skeleton } from './skeleton';

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  loading?: boolean;
  className?: string;
  /** Optional footer (e.g. a link). */
  footer?: React.ReactNode;
}

/** Compact KPI tile used on dashboards and shift summaries. */
export function StatCard({ label, value, hint, loading, className, footer }: StatCardProps) {
  return (
    <Card className={className}>
      <CardContent className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        {loading ? (
          <Skeleton className="h-8 w-24" />
        ) : (
          <p className="text-2xl font-bold tabular-nums text-navy-900">{value}</p>
        )}
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        {footer ? <div className={cn('mt-1 text-sm')}>{footer}</div> : null}
      </CardContent>
    </Card>
  );
}
