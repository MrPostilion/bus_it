/**
 * Status and category enums. Values are the persisted strings: never rename a value
 * once data exists; add new values instead.
 *
 * Pattern: `const X = {...} as const` + `type X = (typeof X)[keyof typeof X]` + `X_VALUES`
 * tuple for Zod (`z.enum(X_VALUES)`).
 */

function values<T extends Record<string, string>>(o: T): [T[keyof T], ...T[keyof T][]] {
  return Object.values(o) as [T[keyof T], ...T[keyof T][]];
}

export const TripStatus = {
  DRAFT: 'DRAFT',
  SCHEDULED: 'SCHEDULED',
  BOARDING: 'BOARDING',
  DEPARTED: 'DEPARTED',
  IN_TRANSIT: 'IN_TRANSIT',
  ARRIVED: 'ARRIVED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
export type TripStatus = (typeof TripStatus)[keyof typeof TripStatus];
export const TRIP_STATUS_VALUES = values(TripStatus);

export const SeatStatus = {
  AVAILABLE: 'AVAILABLE',
  HELD: 'HELD',
  BOOKED: 'BOOKED',
  BLOCKED: 'BLOCKED',
} as const;
export type SeatStatus = (typeof SeatStatus)[keyof typeof SeatStatus];
export const SEAT_STATUS_VALUES = values(SeatStatus);

export const SeatHoldStatus = {
  ACTIVE: 'ACTIVE',
  CONVERTED: 'CONVERTED',
  RELEASED: 'RELEASED',
  EXPIRED: 'EXPIRED',
} as const;
export type SeatHoldStatus = (typeof SeatHoldStatus)[keyof typeof SeatHoldStatus];
export const SEAT_HOLD_STATUS_VALUES = values(SeatHoldStatus);

export const BookingStatus = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  CONFIRMED: 'CONFIRMED',
  /** Payment verified but seats could not be confirmed (e.g. hold expired and seat resold). Refund workflow. */
  PAYMENT_EXCEPTION: 'PAYMENT_EXCEPTION',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
} as const;
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus];
export const BOOKING_STATUS_VALUES = values(BookingStatus);

export const PaymentStatus = {
  INITIATED: 'INITIATED',
  PENDING: 'PENDING',
  SUCCESSFUL: 'SUCCESSFUL',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
  REFUND_PENDING: 'REFUND_PENDING',
  REFUNDED: 'REFUNDED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];
export const PAYMENT_STATUS_VALUES = values(PaymentStatus);

export const PaymentMethod = {
  MOBILE_MONEY: 'MOBILE_MONEY',
  CARD: 'CARD',
  CASH: 'CASH',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];
export const PAYMENT_METHOD_VALUES = values(PaymentMethod);

export const PaymentProviderId = {
  MOCK: 'MOCK',
  AIRTEL_MONEY: 'AIRTEL_MONEY',
  MTN_MOMO: 'MTN_MOMO',
  ZAMTEL_KWACHA: 'ZAMTEL_KWACHA',
  CARD_GATEWAY: 'CARD_GATEWAY',
  /** Authorised counter cash; no external provider. */
  CASH_COUNTER: 'CASH_COUNTER',
} as const;
export type PaymentProviderId = (typeof PaymentProviderId)[keyof typeof PaymentProviderId];
export const PAYMENT_PROVIDER_VALUES = values(PaymentProviderId);

export const PaymentPurpose = {
  BOOKING: 'BOOKING',
  PARCEL: 'PARCEL',
} as const;
export type PaymentPurpose = (typeof PaymentPurpose)[keyof typeof PaymentPurpose];
export const PAYMENT_PURPOSE_VALUES = values(PaymentPurpose);

export const RefundStatus = {
  REQUESTED: 'REQUESTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type RefundStatus = (typeof RefundStatus)[keyof typeof RefundStatus];
export const REFUND_STATUS_VALUES = values(RefundStatus);

/**
 * Why a verified provider result could not simply confirm what it paid for (docs/adr/0020).
 * The money is always recorded (GROSS_RECEIPT) when its amount and currency are known; the
 * exception is then resolved by a refund or a rebook, never dropped.
 */
export const PaymentExceptionReason = {
  /** Seats were resold before the money arrived. */
  SEATS_LOST: 'SEATS_LOST',
  /** Booking or parcel was cancelled, refunded or expired with no seats to confirm. */
  NOT_PAYABLE: 'NOT_PAYABLE',
  /** The booking was already confirmed (or in exception) by another payment. */
  DUPLICATE_PAYMENT: 'DUPLICATE_PAYMENT',
  /** Provider reported a different amount than the payment expected. */
  AMOUNT_MISMATCH: 'AMOUNT_MISMATCH',
  /** Provider reported success without an amount, so the receipt cannot be verified. */
  AMOUNT_UNVERIFIED: 'AMOUNT_UNVERIFIED',
  /** Provider reported a currency other than ZMW. */
  CURRENCY_MISMATCH: 'CURRENCY_MISMATCH',
} as const;
export type PaymentExceptionReason =
  (typeof PaymentExceptionReason)[keyof typeof PaymentExceptionReason];
export const PAYMENT_EXCEPTION_REASON_VALUES = values(PaymentExceptionReason);

export const PaymentExceptionStatus = {
  OPEN: 'OPEN',
  RESOLVED: 'RESOLVED',
} as const;
export type PaymentExceptionStatus =
  (typeof PaymentExceptionStatus)[keyof typeof PaymentExceptionStatus];
export const PAYMENT_EXCEPTION_STATUS_VALUES = values(PaymentExceptionStatus);

export const TicketStatus = {
  ISSUED: 'ISSUED',
  BOARDED: 'BOARDED',
  USED: 'USED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
  EXPIRED: 'EXPIRED',
} as const;
export type TicketStatus = (typeof TicketStatus)[keyof typeof TicketStatus];
export const TICKET_STATUS_VALUES = values(TicketStatus);

export const ParcelStatus = {
  REGISTERED: 'REGISTERED',
  PAYMENT_PENDING: 'PAYMENT_PENDING',
  ACCEPTED: 'ACCEPTED',
  AWAITING_DISPATCH: 'AWAITING_DISPATCH',
  LOADED: 'LOADED',
  IN_TRANSIT: 'IN_TRANSIT',
  ARRIVED: 'ARRIVED',
  READY_FOR_COLLECTION: 'READY_FOR_COLLECTION',
  COLLECTED: 'COLLECTED',
  DELIVERED: 'DELIVERED',
  RETURNED: 'RETURNED',
  EXCEPTION: 'EXCEPTION',
  CANCELLED: 'CANCELLED',
} as const;
export type ParcelStatus = (typeof ParcelStatus)[keyof typeof ParcelStatus];
export const PARCEL_STATUS_VALUES = values(ParcelStatus);

export const ParcelPaymentStatus = {
  UNPAID: 'UNPAID',
  PENDING: 'PENDING',
  PAID: 'PAID',
  REFUNDED: 'REFUNDED',
} as const;
export type ParcelPaymentStatus = (typeof ParcelPaymentStatus)[keyof typeof ParcelPaymentStatus];
export const PARCEL_PAYMENT_STATUS_VALUES = values(ParcelPaymentStatus);

export const OperatorStatus = {
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  DEACTIVATED: 'DEACTIVATED',
} as const;
export type OperatorStatus = (typeof OperatorStatus)[keyof typeof OperatorStatus];
export const OPERATOR_STATUS_VALUES = values(OperatorStatus);

export const UserStatus = {
  INVITED: 'INVITED',
  ACTIVE: 'ACTIVE',
  DEACTIVATED: 'DEACTIVATED',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];
export const USER_STATUS_VALUES = values(UserStatus);

export const BusStatus = {
  ACTIVE: 'ACTIVE',
  MAINTENANCE: 'MAINTENANCE',
  OUT_OF_SERVICE: 'OUT_OF_SERVICE',
  RETIRED: 'RETIRED',
} as const;
export type BusStatus = (typeof BusStatus)[keyof typeof BusStatus];
export const BUS_STATUS_VALUES = values(BusStatus);

export const BusType = {
  STANDARD: 'STANDARD',
  SEMI_LUXURY: 'SEMI_LUXURY',
  LUXURY: 'LUXURY',
  MINIBUS: 'MINIBUS',
  DOUBLE_DECKER: 'DOUBLE_DECKER',
} as const;
export type BusType = (typeof BusType)[keyof typeof BusType];
export const BUS_TYPE_VALUES = values(BusType);

export const Amenity = {
  AIR_CONDITIONING: 'AIR_CONDITIONING',
  WIFI: 'WIFI',
  USB_CHARGING: 'USB_CHARGING',
  TOILET: 'TOILET',
  TV: 'TV',
  RECLINING_SEATS: 'RECLINING_SEATS',
  REFRESHMENTS: 'REFRESHMENTS',
  LUGGAGE_HOLD: 'LUGGAGE_HOLD',
} as const;
export type Amenity = (typeof Amenity)[keyof typeof Amenity];
export const AMENITY_VALUES = values(Amenity);

/** Cell types in a seat layout grid. */
export const SeatCellType = {
  SEAT: 'SEAT',
  AISLE: 'AISLE',
  DRIVER: 'DRIVER',
  DOOR: 'DOOR',
  TOILET: 'TOILET',
  STAIRS: 'STAIRS',
  EMPTY: 'EMPTY',
} as const;
export type SeatCellType = (typeof SeatCellType)[keyof typeof SeatCellType];
export const SEAT_CELL_TYPE_VALUES = values(SeatCellType);

export const RecordStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;
export type RecordStatus = (typeof RecordStatus)[keyof typeof RecordStatus];
export const RECORD_STATUS_VALUES = values(RecordStatus);

export const SalesChannel = {
  ONLINE: 'ONLINE',
  COUNTER: 'COUNTER',
} as const;
export type SalesChannel = (typeof SalesChannel)[keyof typeof SalesChannel];
export const SALES_CHANNEL_VALUES = values(SalesChannel);

export const BoardingResult = {
  GREEN: 'GREEN',
  AMBER: 'AMBER',
  RED: 'RED',
} as const;
export type BoardingResult = (typeof BoardingResult)[keyof typeof BoardingResult];
export const BOARDING_RESULT_VALUES = values(BoardingResult);

export const BoardingReason = {
  VALID: 'VALID',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  UNKNOWN_KEY: 'UNKNOWN_KEY',
  TICKET_NOT_FOUND: 'TICKET_NOT_FOUND',
  WRONG_TRIP: 'WRONG_TRIP',
  ALREADY_BOARDED: 'ALREADY_BOARDED',
  TICKET_CANCELLED: 'TICKET_CANCELLED',
  TICKET_REFUNDED: 'TICKET_REFUNDED',
  TICKET_EXPIRED: 'TICKET_EXPIRED',
  PAYMENT_NOT_CONFIRMED: 'PAYMENT_NOT_CONFIRMED',
  /** Amber: ticket valid but boarding stop differs from the scan stop. */
  BOARDING_POINT_MISMATCH: 'BOARDING_POINT_MISMATCH',
  /** Amber: conductor confirmed after manual verification. */
  MANUAL_OVERRIDE: 'MANUAL_OVERRIDE',
} as const;
export type BoardingReason = (typeof BoardingReason)[keyof typeof BoardingReason];
export const BOARDING_REASON_VALUES = values(BoardingReason);

export const ScanMode = {
  ONLINE: 'ONLINE',
  OFFLINE: 'OFFLINE',
  MANUAL: 'MANUAL',
} as const;
export type ScanMode = (typeof ScanMode)[keyof typeof ScanMode];
export const SCAN_MODE_VALUES = values(ScanMode);

export const CashierShiftStatus = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  RECONCILED: 'RECONCILED',
} as const;
export type CashierShiftStatus = (typeof CashierShiftStatus)[keyof typeof CashierShiftStatus];
export const CASHIER_SHIFT_STATUS_VALUES = values(CashierShiftStatus);

export const NotificationChannel = {
  PUSH: 'PUSH',
  SMS: 'SMS',
  WHATSAPP: 'WHATSAPP',
  EMAIL: 'EMAIL',
} as const;
export type NotificationChannel = (typeof NotificationChannel)[keyof typeof NotificationChannel];
export const NOTIFICATION_CHANNEL_VALUES = values(NotificationChannel);

export const NotificationStatus = {
  PENDING: 'PENDING',
  SENT: 'SENT',
  DELIVERED: 'DELIVERED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type NotificationStatus = (typeof NotificationStatus)[keyof typeof NotificationStatus];
export const NOTIFICATION_STATUS_VALUES = values(NotificationStatus);

export const NotificationTemplate = {
  BOOKING_CONFIRMED: 'BOOKING_CONFIRMED',
  PAYMENT_CONFIRMED: 'PAYMENT_CONFIRMED',
  DEPARTURE_REMINDER: 'DEPARTURE_REMINDER',
  TRIP_CANCELLED: 'TRIP_CANCELLED',
  TRIP_DELAYED: 'TRIP_DELAYED',
  PARCEL_ACCEPTED: 'PARCEL_ACCEPTED',
  PARCEL_DISPATCHED: 'PARCEL_DISPATCHED',
  PARCEL_ARRIVED: 'PARCEL_ARRIVED',
  PARCEL_COLLECTION_OTP: 'PARCEL_COLLECTION_OTP',
  PARCEL_COLLECTED: 'PARCEL_COLLECTED',
  REFUND_PROCESSED: 'REFUND_PROCESSED',
} as const;
export type NotificationTemplate = (typeof NotificationTemplate)[keyof typeof NotificationTemplate];
export const NOTIFICATION_TEMPLATE_VALUES = values(NotificationTemplate);

export const LedgerEntryType = {
  GROSS_RECEIPT: 'GROSS_RECEIPT',
  PLATFORM_COMMISSION: 'PLATFORM_COMMISSION',
  BOOKING_FEE: 'BOOKING_FEE',
  PROVIDER_FEE: 'PROVIDER_FEE',
  OPERATOR_NET: 'OPERATOR_NET',
  REFUND: 'REFUND',
  COMMISSION_REVERSAL: 'COMMISSION_REVERSAL',
  ADJUSTMENT: 'ADJUSTMENT',
  SETTLEMENT: 'SETTLEMENT',
} as const;
export type LedgerEntryType = (typeof LedgerEntryType)[keyof typeof LedgerEntryType];
export const LEDGER_ENTRY_TYPE_VALUES = values(LedgerEntryType);

export const LedgerDirection = {
  CREDIT: 'CREDIT',
  DEBIT: 'DEBIT',
} as const;
export type LedgerDirection = (typeof LedgerDirection)[keyof typeof LedgerDirection];
export const LEDGER_DIRECTION_VALUES = values(LedgerDirection);

export const SettlementStatus = {
  DRAFT: 'DRAFT',
  ISSUED: 'ISSUED',
  CONFIRMED: 'CONFIRMED',
  DISPUTED: 'DISPUTED',
} as const;
export type SettlementStatus = (typeof SettlementStatus)[keyof typeof SettlementStatus];
export const SETTLEMENT_STATUS_VALUES = values(SettlementStatus);

export const BookingFeeBorneBy = {
  CUSTOMER: 'CUSTOMER',
  OPERATOR: 'OPERATOR',
} as const;
export type BookingFeeBorneBy = (typeof BookingFeeBorneBy)[keyof typeof BookingFeeBorneBy];
export const BOOKING_FEE_BORNE_BY_VALUES = values(BookingFeeBorneBy);

export const IdempotencyStatus = {
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type IdempotencyStatus = (typeof IdempotencyStatus)[keyof typeof IdempotencyStatus];

export const OutboxStatus = {
  PENDING: 'PENDING',
  PROCESSED: 'PROCESSED',
  FAILED: 'FAILED',
} as const;
export type OutboxStatus = (typeof OutboxStatus)[keyof typeof OutboxStatus];

export const OutboxEventType = {
  BOOKING_CONFIRMED: 'BOOKING_CONFIRMED',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  PAYMENT_EXCEPTION: 'PAYMENT_EXCEPTION',
  PAYMENT_SUCCEEDED: 'PAYMENT_SUCCEEDED',
  REFUND_COMPLETED: 'REFUND_COMPLETED',
  TRIP_CANCELLED: 'TRIP_CANCELLED',
  TRIP_DELAYED: 'TRIP_DELAYED',
  TRIP_STATUS_CHANGED: 'TRIP_STATUS_CHANGED',
  PARCEL_STATUS_CHANGED: 'PARCEL_STATUS_CHANGED',
  PARCEL_COLLECTION_OTP_ISSUED: 'PARCEL_COLLECTION_OTP_ISSUED',
} as const;
export type OutboxEventType = (typeof OutboxEventType)[keyof typeof OutboxEventType];
export const OUTBOX_EVENT_TYPE_VALUES = values(OutboxEventType);

export const TripEventType = {
  STATUS_CHANGED: 'STATUS_CHANGED',
  CREW_ASSIGNED: 'CREW_ASSIGNED',
  BUS_ASSIGNED: 'BUS_ASSIGNED',
  DELAY_REPORTED: 'DELAY_REPORTED',
  OFFLINE_DEVICE_DESIGNATED: 'OFFLINE_DEVICE_DESIGNATED',
  MANIFEST_DOWNLOADED: 'MANIFEST_DOWNLOADED',
  NOTE: 'NOTE',
} as const;
export type TripEventType = (typeof TripEventType)[keyof typeof TripEventType];
export const TRIP_EVENT_TYPE_VALUES = values(TripEventType);

/** Actions a parcel agent/crew scan can request. Mapped to target statuses in parcels.ts. */
export const ParcelScanAction = {
  ACCEPT: 'ACCEPT',
  QUEUE_FOR_DISPATCH: 'QUEUE_FOR_DISPATCH',
  LOAD: 'LOAD',
  UNLOAD: 'UNLOAD',
  DEPART: 'DEPART',
  ARRIVE: 'ARRIVE',
  READY_FOR_COLLECTION: 'READY_FOR_COLLECTION',
  RETURN: 'RETURN',
  RAISE_EXCEPTION: 'RAISE_EXCEPTION',
} as const;
export type ParcelScanAction = (typeof ParcelScanAction)[keyof typeof ParcelScanAction];
export const PARCEL_SCAN_ACTION_VALUES = values(ParcelScanAction);

export const DeviceKind = {
  CREW_PHONE: 'CREW_PHONE',
  COUNTER_TERMINAL: 'COUNTER_TERMINAL',
  GPS_TRACKER: 'GPS_TRACKER',
} as const;
export type DeviceKind = (typeof DeviceKind)[keyof typeof DeviceKind];
export const DEVICE_KIND_VALUES = values(DeviceKind);

export const AppEnvironment = {
  LOCAL: 'local',
  DEV: 'dev',
  STAGING: 'staging',
  PRODUCTION: 'production',
} as const;
export type AppEnvironment = (typeof AppEnvironment)[keyof typeof AppEnvironment];
export const APP_ENVIRONMENT_VALUES = values(AppEnvironment);
