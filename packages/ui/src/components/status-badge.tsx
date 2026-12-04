import * as React from 'react';
import { Badge, type BadgeProps } from './badge';

type Tone = NonNullable<BadgeProps['tone']>;

/**
 * Tone per persisted enum value in @bus-it/shared (operator, user, bus, record, trip, booking,
 * payment, refund, ticket, parcel, shift, settlement, notification statuses). Values that appear
 * in several enums share a tone. Unknown values render neutral so new enum values never break the
 * UI. The label is always text, never colour alone.
 */
export const STATUS_TONES: Readonly<Record<string, Tone>> = {
  // success
  ACTIVE: 'success',
  CONFIRMED: 'success',
  SUCCESSFUL: 'success',
  COMPLETED: 'success',
  ISSUED: 'success',
  PAID: 'success',
  COLLECTED: 'success',
  DELIVERED: 'success',
  RECONCILED: 'success',
  SENT: 'success',
  APPROVED: 'success',
  ARRIVED: 'success',
  READY_FOR_COLLECTION: 'success',
  // in progress / informational
  SCHEDULED: 'info',
  BOARDING: 'info',
  DEPARTED: 'info',
  IN_TRANSIT: 'info',
  LOADED: 'info',
  ACCEPTED: 'info',
  AWAITING_DISPATCH: 'info',
  PROCESSING: 'info',
  BOARDED: 'info',
  USED: 'info',
  OPEN: 'info',
  INVITED: 'info',
  BOOKED: 'info',
  // waiting / attention
  PENDING_APPROVAL: 'warning',
  PENDING_PAYMENT: 'warning',
  PENDING: 'warning',
  INITIATED: 'warning',
  REQUESTED: 'warning',
  REGISTERED: 'warning',
  PAYMENT_PENDING: 'warning',
  UNPAID: 'warning',
  REFUND_PENDING: 'warning',
  HELD: 'warning',
  MAINTENANCE: 'warning',
  DISPUTED: 'warning',
  // negative
  SUSPENDED: 'danger',
  DEACTIVATED: 'danger',
  OUT_OF_SERVICE: 'danger',
  CANCELLED: 'danger',
  FAILED: 'danger',
  REJECTED: 'danger',
  EXPIRED: 'danger',
  EXCEPTION: 'danger',
  PAYMENT_EXCEPTION: 'danger',
  BLOCKED: 'danger',
  // neutral
  DRAFT: 'neutral',
  CLOSED: 'neutral',
  INACTIVE: 'neutral',
  RETIRED: 'neutral',
  AVAILABLE: 'neutral',
  REFUNDED: 'neutral',
  RETURNED: 'neutral',
  RELEASED: 'neutral',
};

export function humanizeEnum(value: string): string {
  const lower = value.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  return (
    <Badge tone={STATUS_TONES[status] ?? 'neutral'} className={className}>
      {label ?? humanizeEnum(status)}
    </Badge>
  );
}
