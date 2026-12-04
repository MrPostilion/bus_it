import * as React from 'react';
import { AlertTriangle, CheckCircle2, Info, Inbox, XCircle } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from './button';

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-white px-6 py-12 text-center',
        className,
      )}
    >
      <Inbox className="h-8 w-8 text-navy-500" aria-hidden="true" />
      <h3 className="text-base font-semibold text-navy-900">{title}</h3>
      {description ? <p className="max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  correlationId,
  onRetry,
  className,
}: {
  title?: string;
  message: React.ReactNode;
  correlationId?: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-lg border border-red-200 bg-red-50 px-6 py-10 text-center',
        className,
      )}
    >
      <XCircle className="h-8 w-8 text-red-700" aria-hidden="true" />
      <h3 className="text-base font-semibold text-red-900">{title}</h3>
      <p className="max-w-md text-sm text-red-900">{message}</p>
      {correlationId ? <p className="text-xs text-red-900">Reference: {correlationId}</p> : null}
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-2">
          Try again
        </Button>
      ) : null}
    </div>
  );
}

const alertStyles = {
  info: { box: 'border-navy-200 bg-navy-50 text-navy-900', icon: Info },
  success: { box: 'border-leaf-200 bg-leaf-50 text-leaf-900', icon: CheckCircle2 },
  warning: { box: 'border-amber-300 bg-amber-50 text-amber-900', icon: AlertTriangle },
  danger: { box: 'border-red-200 bg-red-50 text-red-900', icon: XCircle },
} as const;

export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: keyof typeof alertStyles;
  title?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const { box, icon: Icon } = alertStyles[tone];
  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      className={cn('flex gap-3 rounded-md border p-3 text-sm', box, className)}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}
