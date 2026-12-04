import { ParcelScanAction, ParcelStatus } from './enums.js';
import { canParcelTransition } from './state-machines.js';

/** Target status for each scan action. Validity still checked against PARCEL_TRANSITIONS. */
export const PARCEL_SCAN_ACTION_TARGET: Readonly<Record<ParcelScanAction, ParcelStatus>> = {
  [ParcelScanAction.ACCEPT]: ParcelStatus.ACCEPTED,
  [ParcelScanAction.QUEUE_FOR_DISPATCH]: ParcelStatus.AWAITING_DISPATCH,
  [ParcelScanAction.LOAD]: ParcelStatus.LOADED,
  [ParcelScanAction.UNLOAD]: ParcelStatus.AWAITING_DISPATCH,
  [ParcelScanAction.DEPART]: ParcelStatus.IN_TRANSIT,
  [ParcelScanAction.ARRIVE]: ParcelStatus.ARRIVED,
  [ParcelScanAction.READY_FOR_COLLECTION]: ParcelStatus.READY_FOR_COLLECTION,
  [ParcelScanAction.RETURN]: ParcelStatus.RETURNED,
  [ParcelScanAction.RAISE_EXCEPTION]: ParcelStatus.EXCEPTION,
};

/** Actions that require a tripId in the scan request. */
export const PARCEL_ACTIONS_REQUIRING_TRIP: readonly ParcelScanAction[] = [
  ParcelScanAction.LOAD,
  ParcelScanAction.DEPART,
];

/** Public tracking shows live bus location only in these statuses. */
export const PARCEL_STATUSES_WITH_LIVE_LOCATION: readonly ParcelStatus[] = [
  ParcelStatus.LOADED,
  ParcelStatus.IN_TRANSIT,
];

/**
 * COLLECTED is never reachable by scan: it requires OTP + employee confirmation +
 * proof of collection via the parcels-collectParcel callable.
 */
export function scanActionAllowed(current: ParcelStatus, action: ParcelScanAction): boolean {
  return canParcelTransition(current, PARCEL_SCAN_ACTION_TARGET[action]);
}

/** Collection OTP policy. */
export const PARCEL_OTP_LENGTH = 6;
export const PARCEL_OTP_MAX_ATTEMPTS = 5;
export const PARCEL_OTP_TTL_HOURS = 72;
