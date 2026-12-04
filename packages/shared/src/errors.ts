/**
 * Application error codes. Callables throw HttpsError(httpsCode, message, details) where
 * details = { appCode, correlationId, fields? }. Clients switch on `appCode`, never on message.
 */

/** Subset of Firebase Functions error codes (kept here so shared has no firebase dependency). */
export type HttpsErrorCode =
  | 'invalid-argument'
  | 'failed-precondition'
  | 'out-of-range'
  | 'unauthenticated'
  | 'permission-denied'
  | 'not-found'
  | 'already-exists'
  | 'aborted'
  | 'resource-exhausted'
  | 'unavailable'
  | 'deadline-exceeded'
  | 'unimplemented'
  | 'internal';

export const AppErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  TENANT_MISMATCH: 'TENANT_MISMATCH',
  MFA_REQUIRED: 'MFA_REQUIRED',
  STALE_CLAIMS: 'STALE_CLAIMS',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  OPERATOR_NOT_ACTIVE: 'OPERATOR_NOT_ACTIVE',
  ROLE_NOT_ASSIGNABLE: 'ROLE_NOT_ASSIGNABLE',
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  DUPLICATE_BUS_REGISTRATION: 'DUPLICATE_BUS_REGISTRATION',
  DUPLICATE_FLEET_NUMBER: 'DUPLICATE_FLEET_NUMBER',
  DUPLICATE_CODE: 'DUPLICATE_CODE',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  RESOURCE_IN_USE: 'RESOURCE_IN_USE',
  BUS_SCHEDULE_CONFLICT: 'BUS_SCHEDULE_CONFLICT',
  CREW_SCHEDULE_CONFLICT: 'CREW_SCHEDULE_CONFLICT',
  TRIP_NOT_BOOKABLE: 'TRIP_NOT_BOOKABLE',
  BOOKING_WINDOW_CLOSED: 'BOOKING_WINDOW_CLOSED',
  SEAT_UNAVAILABLE: 'SEAT_UNAVAILABLE',
  HOLD_EXPIRED: 'HOLD_EXPIRED',
  HOLD_LIMIT_EXCEEDED: 'HOLD_LIMIT_EXCEEDED',
  FARE_NOT_CONFIGURED: 'FARE_NOT_CONFIGURED',
  PAYMENT_AMOUNT_MISMATCH: 'PAYMENT_AMOUNT_MISMATCH',
  PAYMENT_PROVIDER_ERROR: 'PAYMENT_PROVIDER_ERROR',
  PAYMENT_PROVIDER_DISABLED: 'PAYMENT_PROVIDER_DISABLED',
  MOCK_PROVIDER_FORBIDDEN: 'MOCK_PROVIDER_FORBIDDEN',
  WEBHOOK_SIGNATURE_INVALID: 'WEBHOOK_SIGNATURE_INVALID',
  WEBHOOK_REPLAYED: 'WEBHOOK_REPLAYED',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',
  SHIFT_NOT_OPEN: 'SHIFT_NOT_OPEN',
  SHIFT_ALREADY_OPEN: 'SHIFT_ALREADY_OPEN',
  QR_INVALID: 'QR_INVALID',
  QR_KEY_UNKNOWN: 'QR_KEY_UNKNOWN',
  TICKET_WRONG_TRIP: 'TICKET_WRONG_TRIP',
  TICKET_ALREADY_BOARDED: 'TICKET_ALREADY_BOARDED',
  TICKET_NOT_VALID: 'TICKET_NOT_VALID',
  NOT_ASSIGNED_TO_TRIP: 'NOT_ASSIGNED_TO_TRIP',
  OFFLINE_DEVICE_NOT_DESIGNATED: 'OFFLINE_DEVICE_NOT_DESIGNATED',
  OFFLINE_DEVICE_ALREADY_DESIGNATED: 'OFFLINE_DEVICE_ALREADY_DESIGNATED',
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_LOCKED: 'OTP_LOCKED',
  PARCEL_ALREADY_COLLECTED: 'PARCEL_ALREADY_COLLECTED',
  PHONE_NOT_VERIFIED: 'PHONE_NOT_VERIFIED',
  RATE_LIMITED: 'RATE_LIMITED',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  INTERNAL: 'INTERNAL',
} as const;
export type AppErrorCode = (typeof AppErrorCode)[keyof typeof AppErrorCode];

export const APP_ERROR_HTTPS_CODE: Readonly<Record<AppErrorCode, HttpsErrorCode>> = {
  VALIDATION_FAILED: 'invalid-argument',
  UNAUTHENTICATED: 'unauthenticated',
  PERMISSION_DENIED: 'permission-denied',
  TENANT_MISMATCH: 'permission-denied',
  MFA_REQUIRED: 'permission-denied',
  STALE_CLAIMS: 'unauthenticated',
  ACCOUNT_INACTIVE: 'permission-denied',
  OPERATOR_NOT_ACTIVE: 'failed-precondition',
  ROLE_NOT_ASSIGNABLE: 'permission-denied',
  NOT_FOUND: 'not-found',
  ALREADY_EXISTS: 'already-exists',
  DUPLICATE_BUS_REGISTRATION: 'already-exists',
  DUPLICATE_FLEET_NUMBER: 'already-exists',
  DUPLICATE_CODE: 'already-exists',
  INVALID_STATE_TRANSITION: 'failed-precondition',
  RESOURCE_IN_USE: 'failed-precondition',
  BUS_SCHEDULE_CONFLICT: 'failed-precondition',
  CREW_SCHEDULE_CONFLICT: 'failed-precondition',
  TRIP_NOT_BOOKABLE: 'failed-precondition',
  BOOKING_WINDOW_CLOSED: 'failed-precondition',
  SEAT_UNAVAILABLE: 'aborted',
  HOLD_EXPIRED: 'failed-precondition',
  HOLD_LIMIT_EXCEEDED: 'resource-exhausted',
  FARE_NOT_CONFIGURED: 'failed-precondition',
  PAYMENT_AMOUNT_MISMATCH: 'failed-precondition',
  PAYMENT_PROVIDER_ERROR: 'unavailable',
  PAYMENT_PROVIDER_DISABLED: 'failed-precondition',
  MOCK_PROVIDER_FORBIDDEN: 'permission-denied',
  WEBHOOK_SIGNATURE_INVALID: 'unauthenticated',
  WEBHOOK_REPLAYED: 'failed-precondition',
  IDEMPOTENCY_KEY_REUSED: 'invalid-argument',
  IDEMPOTENCY_IN_PROGRESS: 'aborted',
  SHIFT_NOT_OPEN: 'failed-precondition',
  SHIFT_ALREADY_OPEN: 'already-exists',
  QR_INVALID: 'invalid-argument',
  QR_KEY_UNKNOWN: 'invalid-argument',
  TICKET_WRONG_TRIP: 'failed-precondition',
  TICKET_ALREADY_BOARDED: 'already-exists',
  TICKET_NOT_VALID: 'failed-precondition',
  NOT_ASSIGNED_TO_TRIP: 'permission-denied',
  OFFLINE_DEVICE_NOT_DESIGNATED: 'permission-denied',
  OFFLINE_DEVICE_ALREADY_DESIGNATED: 'already-exists',
  OTP_INVALID: 'invalid-argument',
  OTP_EXPIRED: 'failed-precondition',
  OTP_LOCKED: 'resource-exhausted',
  PARCEL_ALREADY_COLLECTED: 'already-exists',
  PHONE_NOT_VERIFIED: 'permission-denied',
  RATE_LIMITED: 'resource-exhausted',
  NOT_IMPLEMENTED: 'unimplemented',
  INTERNAL: 'internal',
};

/** `details` payload attached to every HttpsError thrown by Bus-It callables. */
export interface AppErrorDetails {
  appCode: AppErrorCode;
  correlationId: string;
  /** Field-level validation messages keyed by dotted path. */
  fields?: Record<string, string[]>;
  /** Extra machine-readable context, never PII (e.g. conflicting seat labels). */
  meta?: Record<string, unknown>;
}
