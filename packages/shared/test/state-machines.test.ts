import { describe, expect, it } from 'vitest';
import { ParcelScanAction, ParcelStatus, PARCEL_STATUS_VALUES, TripStatus } from '../src/enums.js';
import {
  assertTransition,
  canParcelTransition,
  canPaymentTransition,
  canRefundTransition,
  canTicketTransition,
  canTripTransition,
  InvalidTransitionError,
  isTerminal,
  PARCEL_TRANSITIONS,
} from '../src/state-machines.js';
import { PARCEL_SCAN_ACTION_TARGET, scanActionAllowed } from '../src/parcels.js';

const S = ParcelStatus;

describe('parcel transitions', () => {
  it('covers every status', () => {
    expect(Object.keys(PARCEL_TRANSITIONS).sort()).toEqual([...PARCEL_STATUS_VALUES].sort());
  });

  it('allows the happy path', () => {
    const path = [
      S.REGISTERED,
      S.PAYMENT_PENDING,
      S.ACCEPTED,
      S.AWAITING_DISPATCH,
      S.LOADED,
      S.IN_TRANSIT,
      S.ARRIVED,
      S.READY_FOR_COLLECTION,
      S.COLLECTED,
    ];
    for (let i = 1; i < path.length; i++) {
      expect(canParcelTransition(path[i - 1]!, path[i]!)).toBe(true);
    }
  });

  it.each([
    [S.REGISTERED, S.LOADED],
    [S.ACCEPTED, S.COLLECTED],
    [S.IN_TRANSIT, S.READY_FOR_COLLECTION],
    [S.ARRIVED, S.COLLECTED],
    [S.COLLECTED, S.READY_FOR_COLLECTION],
    [S.COLLECTED, S.COLLECTED],
    [S.CANCELLED, S.ACCEPTED],
    [S.IN_TRANSIT, S.CANCELLED],
  ])('rejects %s -> %s', (from, to) => {
    expect(canParcelTransition(from, to)).toBe(false);
  });

  it('treats terminal states as terminal', () => {
    for (const s of [S.COLLECTED, S.DELIVERED, S.RETURNED, S.CANCELLED]) {
      expect(isTerminal(PARCEL_TRANSITIONS, s)).toBe(true);
    }
    expect(isTerminal(PARCEL_TRANSITIONS, S.EXCEPTION)).toBe(false);
  });

  it('assertTransition throws a typed error', () => {
    expect(() => assertTransition('parcel', PARCEL_TRANSITIONS, S.COLLECTED, S.ARRIVED)).toThrow(
      InvalidTransitionError,
    );
    expect(() =>
      assertTransition('parcel', PARCEL_TRANSITIONS, S.ARRIVED, S.READY_FOR_COLLECTION),
    ).not.toThrow();
  });

  it('never lets a scan collect a parcel (collection needs OTP + proof)', () => {
    expect(Object.values(PARCEL_SCAN_ACTION_TARGET)).not.toContain(S.COLLECTED);
  });

  it('maps scan actions through the table', () => {
    expect(scanActionAllowed(S.AWAITING_DISPATCH, ParcelScanAction.LOAD)).toBe(true);
    expect(scanActionAllowed(S.ACCEPTED, ParcelScanAction.LOAD)).toBe(false);
    expect(scanActionAllowed(S.LOADED, ParcelScanAction.UNLOAD)).toBe(true);
  });
});

describe('other state machines', () => {
  it('trip', () => {
    expect(canTripTransition(TripStatus.SCHEDULED, TripStatus.BOARDING)).toBe(true);
    expect(canTripTransition(TripStatus.DEPARTED, TripStatus.CANCELLED)).toBe(false);
    expect(canTripTransition(TripStatus.COMPLETED, TripStatus.SCHEDULED)).toBe(false);
  });
  it('payment', () => {
    expect(canPaymentTransition('PENDING', 'SUCCESSFUL')).toBe(true);
    expect(canPaymentTransition('EXPIRED', 'SUCCESSFUL')).toBe(true);
    // A verified late success after FAILED is recorded, not dropped (docs/adr/0020).
    expect(canPaymentTransition('FAILED', 'SUCCESSFUL')).toBe(true);
    expect(canPaymentTransition('FAILED', 'PENDING')).toBe(false);
    expect(canPaymentTransition('REFUNDED', 'SUCCESSFUL')).toBe(false);
  });
  it('refund', () => {
    expect(canRefundTransition('REQUESTED', 'APPROVED')).toBe(true);
    expect(canRefundTransition('APPROVED', 'COMPLETED')).toBe(true);
    expect(canRefundTransition('APPROVED', 'APPROVED')).toBe(false);
    expect(canRefundTransition('COMPLETED', 'APPROVED')).toBe(false);
    expect(canRefundTransition('REQUESTED', 'COMPLETED')).toBe(false);
  });
  it('ticket', () => {
    expect(canTicketTransition('ISSUED', 'BOARDED')).toBe(true);
    expect(canTicketTransition('BOARDED', 'BOARDED')).toBe(false);
    expect(canTicketTransition('USED', 'ISSUED')).toBe(false);
  });
});
