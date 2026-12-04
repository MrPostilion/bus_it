import { AppErrorCode } from '@bus-it/shared';

export type ClientErrorCode = AppErrorCode | 'NETWORK' | 'INVALID_RESPONSE' | 'UNKNOWN';

/** User-friendly copy for every shared app error code (the Record type forces completeness). */
export const USER_MESSAGES: Readonly<Record<AppErrorCode, string>> = {
  VALIDATION_FAILED: 'Some of the details are not valid. Please check the highlighted fields.',
  UNAUTHENTICATED: 'Your session has expired. Please sign in again.',
  PERMISSION_DENIED: 'You do not have permission to do that.',
  TENANT_MISMATCH: 'That record belongs to a different operator.',
  MFA_REQUIRED: 'Two-step verification is required. Please sign in again and enter your code.',
  STALE_CLAIMS: 'Your access was updated. Please sign in again.',
  ACCOUNT_INACTIVE: 'This account is not active. Contact your administrator.',
  OPERATOR_NOT_ACTIVE: 'This operator is not active yet, so this action is unavailable.',
  ROLE_NOT_ASSIGNABLE: 'You cannot assign that role.',
  NOT_FOUND: 'We could not find that record.',
  ALREADY_EXISTS: 'That record already exists.',
  DUPLICATE_BUS_REGISTRATION: 'A bus with that registration number already exists.',
  DUPLICATE_FLEET_NUMBER: 'A bus with that fleet number already exists.',
  DUPLICATE_CODE: 'That code is already in use. Choose a different one.',
  INVALID_STATE_TRANSITION: 'That change is not allowed from the current status.',
  RESOURCE_IN_USE:
    'This is in use (for example by upcoming trips), so it cannot be changed that way.',
  BUS_SCHEDULE_CONFLICT: 'That bus is already scheduled at this time.',
  CREW_SCHEDULE_CONFLICT: 'That crew member is already scheduled at this time.',
  TRIP_NOT_BOOKABLE: 'This trip cannot be booked.',
  BOOKING_WINDOW_CLOSED: 'Booking for this trip is closed.',
  SEAT_UNAVAILABLE: 'One or more seats are no longer available.',
  HOLD_EXPIRED: 'The seat hold has expired.',
  HOLD_LIMIT_EXCEEDED: 'Too many seats are on hold. Complete or release a booking first.',
  FARE_NOT_CONFIGURED: 'No fare is configured for that journey.',
  PAYMENT_AMOUNT_MISMATCH: 'The payment amount does not match the booking.',
  PAYMENT_PROVIDER_ERROR: 'The payment provider is unavailable. Please try again shortly.',
  PAYMENT_PROVIDER_DISABLED: 'That payment method is currently disabled.',
  MOCK_PROVIDER_FORBIDDEN: 'Test payment providers are not available in production.',
  WEBHOOK_SIGNATURE_INVALID: 'The payment notification could not be verified.',
  WEBHOOK_REPLAYED: 'That payment notification was already processed.',
  IDEMPOTENCY_KEY_REUSED: 'This request was already submitted with different details. Start again.',
  IDEMPOTENCY_IN_PROGRESS: 'This request is still being processed. Please wait a moment.',
  SHIFT_NOT_OPEN: 'No cashier shift is open.',
  SHIFT_ALREADY_OPEN: 'A cashier shift is already open.',
  QR_INVALID: 'That QR code is not valid.',
  QR_KEY_UNKNOWN: 'That QR code was signed with an unknown key.',
  TICKET_WRONG_TRIP: 'That ticket is for a different trip.',
  TICKET_ALREADY_BOARDED: 'That ticket has already been used to board.',
  TICKET_NOT_VALID: 'That ticket is not valid.',
  NOT_ASSIGNED_TO_TRIP: 'You are not assigned to this trip.',
  OFFLINE_DEVICE_NOT_DESIGNATED: 'This device is not designated for offline boarding.',
  OFFLINE_DEVICE_ALREADY_DESIGNATED: 'Another device is already designated for offline boarding.',
  OTP_INVALID: 'That code is not correct.',
  OTP_EXPIRED: 'That code has expired. Request a new one.',
  OTP_LOCKED: 'Too many wrong attempts. Please wait before trying again.',
  PARCEL_ALREADY_COLLECTED: 'That parcel has already been collected.',
  PHONE_NOT_VERIFIED: 'Please verify your phone number first.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
  NOT_IMPLEMENTED: 'That feature is not available yet.',
  INTERNAL: 'Something went wrong on our side. Please try again.',
};

const NON_APP_MESSAGES: Readonly<Record<Exclude<ClientErrorCode, AppErrorCode>, string>> = {
  NETWORK: 'We could not reach the server. Check your connection and try again.',
  INVALID_RESPONSE: 'The server returned an unexpected response. Please try again.',
  UNKNOWN: 'Something went wrong. Please try again.',
};

export function friendlyMessage(code: ClientErrorCode): string {
  return code in USER_MESSAGES
    ? USER_MESSAGES[code as AppErrorCode]
    : NON_APP_MESSAGES[code as Exclude<ClientErrorCode, AppErrorCode>];
}

export interface ApiErrorInit {
  code: ClientErrorCode;
  /** Field-level messages keyed by dotted path (from `details.fields` or local validation). */
  fields?: Record<string, string[]> | undefined;
  correlationId?: string | null | undefined;
  meta?: Record<string, unknown> | undefined;
  /** Firebase functions error code, e.g. "functions/permission-denied". */
  transportCode?: string | undefined;
  cause?: unknown;
}

/** Error thrown by every wrapper in this package. `message` is safe to show to users. */
export class ApiError extends Error {
  readonly code: ClientErrorCode;
  readonly fields: Record<string, string[]>;
  readonly correlationId: string | null;
  readonly meta: Record<string, unknown>;
  readonly transportCode: string | null;

  constructor(init: ApiErrorInit) {
    super(friendlyMessage(init.code), init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ApiError';
    this.code = init.code;
    this.fields = init.fields ?? {};
    this.correlationId = init.correlationId ?? null;
    this.meta = init.meta ?? {};
    this.transportCode = init.transportCode ?? null;
  }

  /** First message for a field path, if any. */
  fieldMessage(path: string): string | undefined {
    return this.fields[path]?.[0];
  }
}

const APP_CODES = new Set<string>(Object.values(AppErrorCode));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/**
 * Maps anything thrown by the Firebase SDK or this package into an ApiError. Branches on
 * `details.appCode` only, never on the server message (docs/API_SPECIFICATION.md).
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isRecord(error)) {
    const transportCode = typeof error.code === 'string' ? error.code : undefined;
    const details = isRecord(error.details) ? error.details : undefined;
    const appCode = details && typeof details.appCode === 'string' ? details.appCode : undefined;
    if (appCode && APP_CODES.has(appCode)) {
      return new ApiError({
        code: appCode as AppErrorCode,
        fields: isRecord(details?.fields)
          ? (details.fields as Record<string, string[]>)
          : undefined,
        correlationId: typeof details?.correlationId === 'string' ? details.correlationId : null,
        meta: isRecord(details?.meta) ? (details.meta as Record<string, unknown>) : undefined,
        transportCode,
        cause: error,
      });
    }
    // Transport-level failures without an appCode.
    switch (transportCode) {
      case 'functions/unavailable':
      case 'functions/deadline-exceeded':
      case 'auth/network-request-failed':
        return new ApiError({ code: 'NETWORK', transportCode, cause: error });
      case 'functions/unauthenticated':
        return new ApiError({ code: 'UNAUTHENTICATED', transportCode, cause: error });
      case 'functions/permission-denied':
        return new ApiError({ code: 'PERMISSION_DENIED', transportCode, cause: error });
      case 'functions/not-found':
        return new ApiError({ code: 'NOT_FOUND', transportCode, cause: error });
      case 'functions/resource-exhausted':
        return new ApiError({ code: 'RATE_LIMITED', transportCode, cause: error });
      case 'functions/invalid-argument':
        return new ApiError({ code: 'VALIDATION_FAILED', transportCode, cause: error });
      case 'functions/internal':
        return new ApiError({ code: 'INTERNAL', transportCode, cause: error });
      case 'permission-denied':
      case 'firestore/permission-denied':
        return new ApiError({ code: 'PERMISSION_DENIED', transportCode, cause: error });
      default:
        break;
    }
  }
  return new ApiError({ code: 'UNKNOWN', cause: error });
}

/** Error codes after which refreshing the ID token (`getIdToken(true)`) and retrying once is worthwhile. */
export function isRefreshable(error: ApiError): boolean {
  return error.code === 'STALE_CLAIMS' || error.code === 'UNAUTHENTICATED';
}
