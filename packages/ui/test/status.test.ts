import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUS_VALUES,
  BUS_STATUS_VALUES,
  OPERATOR_STATUS_VALUES,
  PARCEL_STATUS_VALUES,
  PAYMENT_STATUS_VALUES,
  RECORD_STATUS_VALUES,
  TICKET_STATUS_VALUES,
  TRIP_STATUS_VALUES,
  USER_STATUS_VALUES,
} from '@bus-it/shared';
import { STATUS_TONES, humanizeEnum } from '../src/components/status-badge';

describe('status badges', () => {
  it('has an explicit tone for every status enum value', () => {
    const all = [
      ...OPERATOR_STATUS_VALUES,
      ...USER_STATUS_VALUES,
      ...BUS_STATUS_VALUES,
      ...RECORD_STATUS_VALUES,
      ...TRIP_STATUS_VALUES,
      ...BOOKING_STATUS_VALUES,
      ...PAYMENT_STATUS_VALUES,
      ...TICKET_STATUS_VALUES,
      ...PARCEL_STATUS_VALUES,
    ];
    const missing = all.filter((v) => !(v in STATUS_TONES));
    expect(missing).toEqual([]);
  });

  it('humanizes enum values', () => {
    expect(humanizeEnum('PENDING_APPROVAL')).toBe('Pending approval');
  });
});
