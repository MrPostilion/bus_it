/**
 * Firestore document shapes. Field-level documentation, ids, access and indexes are in
 * docs/DATABASE_SCHEMA.md. These types are SDK-agnostic: TimestampLike / GeoPointLike are
 * satisfied by both firebase-admin and the web/client SDK classes.
 *
 * Conventions: all instants are UTC Timestamps; money is integer minor units (`*Minor`);
 * phone numbers are E.164; tenant-owned docs carry `operatorId`.
 */
import type {
  Amenity,
  BoardingReason,
  BoardingResult,
  BookingFeeBorneBy,
  BookingStatus,
  BusStatus,
  BusType,
  CashierShiftStatus,
  DeviceKind,
  IdempotencyStatus,
  LedgerDirection,
  LedgerEntryType,
  NotificationChannel,
  NotificationStatus,
  NotificationTemplate,
  OperatorStatus,
  OutboxEventType,
  OutboxStatus,
  ParcelPaymentStatus,
  ParcelScanAction,
  ParcelStatus,
  PaymentExceptionReason,
  PaymentExceptionStatus,
  PaymentMethod,
  PaymentProviderId,
  PaymentPurpose,
  PaymentStatus,
  RecordStatus,
  RefundStatus,
  SalesChannel,
  ScanMode,
  SeatCellType,
  SeatHoldStatus,
  SeatStatus,
  SettlementStatus,
  TicketStatus,
  TripEventType,
  TripStatus,
  UserStatus,
} from '../enums.js';
import type { CurrencyCode } from '../money.js';
import type { Permission, Role } from '../roles.js';

export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toMillis(): number;
}

export interface GeoPointLike {
  readonly latitude: number;
  readonly longitude: number;
}

/** uid of the acting user, or 'system:<job>' for scheduled/trigger writes. */
export type ActorId = string;

export interface Audited {
  /** Document schema version for migrations; 1 for all documents written in Week 1. */
  schemaVersion: number;
  createdAt: TimestampLike;
  createdBy: ActorId;
  updatedAt: TimestampLike;
  updatedBy: ActorId;
}

export interface TenantOwned {
  operatorId: string;
}

// ---------------------------------------------------------------- identity & tenancy

/** users/{uid} */
export interface UserDoc extends Audited {
  uid: string;
  role: Role;
  operatorId: string | null;
  status: UserStatus;
  displayName: string;
  phoneE164: string | null;
  email: string | null;
  /** Mirrors custom claim `cv`; bump on any role/operator/status change to invalidate tokens. */
  claimsVersion: number;
  permissionGrants: Permission[];
  permissionRevokes: Permission[];
  mfaEnrolled: boolean;
  lastSeenAt: TimestampLike | null;
}

export interface OperatorSettings {
  /** How many days ahead trips may be booked. */
  bookingOpenDaysAhead: number;
  /** Online sales close this many minutes before departure. */
  onlineBookingCloseMinutes: number;
  /** Counter sales close this many minutes before departure. */
  counterBookingCloseMinutes: number;
  /** Customer-facing support phone. */
  supportPhoneE164: string | null;
}

/** operators/{operatorId} */
export interface OperatorDoc extends Audited {
  id: string;
  name: string;
  tradingName: string | null;
  slug: string;
  /** PACRA company registration number. */
  registrationNumber: string;
  tpin: string | null;
  /** RTSA road service permit reference. */
  roadServicePermitNumber: string | null;
  contactEmail: string;
  contactPhoneE164: string;
  physicalAddress: string;
  logoPath: string | null;
  status: OperatorStatus;
  statusReason: string | null;
  approvedAt: TimestampLike | null;
  approvedBy: ActorId | null;
  activeCommissionRuleId: string | null;
  settings: OperatorSettings;
}

/** operatorEmployees/{uid} */
export interface OperatorEmployeeDoc extends Audited, TenantOwned {
  uid: string;
  role: Role;
  displayName: string;
  employeeNumber: string | null;
  phoneE164: string | null;
  email: string | null;
  homeStationId: string | null;
  status: UserStatus;
  deactivatedAt: TimestampLike | null;
  deactivatedBy: ActorId | null;
  deactivationReason: string | null;
}

// ---------------------------------------------------------------- reference data

/** cities/{cityId}  (id = lowercase slug, e.g. "lusaka") */
export interface CityDoc extends Audited {
  id: string;
  name: string;
  province: string;
  countryCode: string;
  location: GeoPointLike;
  geohash: string;
  isPopular: boolean;
  status: RecordStatus;
}

/** stations/{stationId} */
export interface StationDoc extends Audited {
  id: string;
  /** Short code, unique per scope (operator or global for shared termini). */
  code: string;
  name: string;
  cityId: string;
  /** null = shared/public terminus curated by the platform. */
  operatorId: string | null;
  address: string;
  location: GeoPointLike;
  geohash: string;
  isBoardingPoint: boolean;
  isParcelCounter: boolean;
  status: RecordStatus;
}

// ---------------------------------------------------------------- fleet

export interface SeatLayoutCell {
  row: number;
  col: number;
  deck: number;
  type: SeatCellType;
  /** Required when type = SEAT; unique within the layout, e.g. "12A". */
  seatLabel: string | null;
  isEmergencyExit: boolean;
  isWindow: boolean;
}

/** seatLayouts/{layoutId}. Immutable once `inUse`; edits create a new layout version. */
export interface SeatLayoutDoc extends Audited, TenantOwned {
  id: string;
  name: string;
  version: number;
  /** Layout this one supersedes, if any. */
  previousLayoutId: string | null;
  decks: number;
  rows: number;
  columns: number;
  cells: SeatLayoutCell[];
  seatLabels: string[];
  seatCount: number;
  inUse: boolean;
  status: RecordStatus;
}

/** buses/{busId} */
export interface BusDoc extends Audited, TenantOwned {
  id: string;
  registrationNumber: string;
  fleetNumber: string;
  make: string;
  model: string;
  year: number | null;
  seatingCapacity: number;
  seatLayoutId: string;
  busType: BusType;
  amenities: Amenity[];
  status: BusStatus;
  defaultDriverUid: string | null;
  defaultConductorUid: string | null;
  photoPath: string | null;
}

// ---------------------------------------------------------------- routes

export interface RouteStop {
  /** Stable id within the route (e.g. "s1"); referenced by fares, trips, bookings. */
  stopId: string;
  seq: number;
  stationId: string;
  cityId: string;
  arrivalOffsetMinutes: number;
  departureOffsetMinutes: number;
  distanceFromOriginKm: number;
  allowBoarding: boolean;
  allowAlighting: boolean;
}

export interface FareRule {
  fromStopId: string;
  toStopId: string;
  amountMinor: number;
}

/** routes/{routeId} */
export interface RouteDoc extends Audited, TenantOwned {
  id: string;
  code: string;
  name: string;
  originCityId: string;
  destinationCityId: string;
  stops: RouteStop[];
  /** Distinct stop stationIds (denormalised so array-contains can find routes using a station). */
  stationIds: string[];
  distanceKm: number;
  durationMinutes: number;
  fares: FareRule[];
  currency: CurrencyCode;
  status: RecordStatus;
}

// ---------------------------------------------------------------- trips & inventory

export interface TripStop extends RouteStop {
  stationName: string;
  cityName: string;
  scheduledArrivalAt: TimestampLike;
  scheduledDepartureAt: TimestampLike;
}

export interface OfflineScannerAssignment {
  deviceId: string;
  uid: string;
  designatedAt: TimestampLike;
  manifestVersion: number;
  manifestIssuedAt: TimestampLike | null;
}

/** trips/{tripId} */
export interface TripDoc extends Audited, TenantOwned {
  id: string;
  operatorName: string;
  operatorLogoPath: string | null;
  routeId: string;
  routeCode: string;
  originCityId: string;
  destinationCityId: string;
  busId: string | null;
  busRegistration: string | null;
  busType: BusType | null;
  amenities: Amenity[];
  seatLayoutId: string;
  seatCapacity: number;
  departureAt: TimestampLike;
  arrivalEta: TimestampLike;
  /** Africa/Lusaka calendar date of departure, YYYY-MM-DD. */
  serviceDate: string;
  stops: TripStop[];
  /** Snapshot of route fares at scheduling time; price changes do not affect sold tickets. */
  fares: FareRule[];
  /** Lowest fare across bookable pairs; shown in search. */
  fromFareMinor: number;
  currency: CurrencyCode;
  driverUid: string | null;
  conductorUid: string | null;
  /** [driverUid, conductorUid] without nulls; `array-contains` for crew queries. */
  crewUids: string[];
  status: TripStatus;
  /** true when status in SCHEDULED..ARRIVED; gates public reads in rules. */
  isPublic: boolean;
  bookingOpensAt: TimestampLike;
  bookingClosesAt: TimestampLike;
  /** Approximate; maintained asynchronously by a seat trigger. Never used for decisions. */
  seatsAvailable: number;
  seatsBooked: number;
  /** `${fromCityId}__${toCityId}__${serviceDate}` for every bookable stop pair. */
  searchKeys: string[];
  offlineScanner: OfflineScannerAssignment | null;
  delayMinutes: number;
  departedAt: TimestampLike | null;
  arrivedAt: TimestampLike | null;
  completedAt: TimestampLike | null;
  cancelledAt: TimestampLike | null;
  cancelReason: string | null;
}

/** trips/{tripId}/seats/{seatLabel}. Authoritative inventory. Contains no PII. */
export interface TripSeatDoc extends TenantOwned {
  tripId: string;
  seatLabel: string;
  row: number;
  col: number;
  deck: number;
  status: SeatStatus;
  holdId: string | null;
  holdExpiresAt: TimestampLike | null;
  bookingId: string | null;
  ticketId: string | null;
  blockedReason: string | null;
  /** Monotonic counter, incremented on every write (debugging/optimistic checks). */
  version: number;
  updatedAt: TimestampLike;
}

/** trips/{tripId}/events/{eventId} */
export interface TripEventDoc extends TenantOwned {
  tripId: string;
  type: TripEventType;
  fromStatus: TripStatus | null;
  toStatus: TripStatus | null;
  actorUid: ActorId;
  deviceId: string | null;
  notes: string | null;
  data: Record<string, unknown>;
  at: TimestampLike;
}

/** scheduleLocks/{BUS|CREW}__{resourceId}: serialises scheduling per bus / crew member. */
export interface ScheduleLockDoc extends TenantOwned {
  resourceType: 'BUS' | 'CREW';
  resourceId: string;
  version: number;
  updatedAt: TimestampLike;
}

/** seatHolds/{holdId} */
export interface SeatHoldDoc extends TenantOwned {
  id: string;
  tripId: string;
  holderUid: string;
  channel: SalesChannel;
  seatLabels: string[];
  boardingStopId: string;
  alightingStopId: string;
  status: SeatHoldStatus;
  createdAt: TimestampLike;
  expiresAt: TimestampLike;
  /** createdAt + SEAT_HOLD_MAX_TOTAL_MINUTES; extensions never pass this. */
  maxExpiresAt: TimestampLike;
  extended: boolean;
  bookingId: string | null;
  releasedAt: TimestampLike | null;
  releaseReason: 'USER' | 'EXPIRED' | 'CONVERTED' | 'TRIP_CANCELLED' | null;
  /** TTL deletion time (createdAt + 30 days). expiresAt is the business expiry, not TTL. */
  ttlAt: TimestampLike;
}

// ---------------------------------------------------------------- bookings & tickets

export interface PassengerInfo {
  seatLabel: string;
  fullName: string;
  phoneE164: string | null;
  isChild: boolean;
}

export interface ContactInfo {
  name: string;
  phoneE164: string;
  email: string | null;
}

/** bookings/{bookingId} */
export interface BookingDoc extends Audited, TenantOwned {
  id: string;
  bookingReference: string;
  tripId: string;
  holdId: string;
  channel: SalesChannel;
  customerUid: string | null;
  agentUid: string | null;
  cashierShiftId: string | null;
  contact: ContactInfo;
  passengers: PassengerInfo[];
  boardingStopId: string;
  alightingStopId: string;
  fromCityId: string;
  toCityId: string;
  departureAt: TimestampLike;
  fareMinorPerSeat: number;
  subtotalMinor: number;
  bookingFeeMinor: number;
  totalMinor: number;
  currency: CurrencyCode;
  status: BookingStatus;
  paymentId: string | null;
  ticketIds: string[];
  commissionRuleId: string | null;
  expiresAt: TimestampLike;
  confirmedAt: TimestampLike | null;
  cancelledAt: TimestampLike | null;
  cancelReason: string | null;
}

/** tickets/{ticketId}. One per passenger seat. */
export interface TicketDoc extends Audited, TenantOwned {
  id: string;
  ticketNumber: string;
  bookingId: string;
  bookingReference: string;
  operatorName: string;
  tripId: string;
  customerUid: string | null;
  contactPhoneE164: string;
  passengerName: string;
  seatLabel: string;
  fromCityName: string;
  toCityName: string;
  boardingStopId: string;
  boardingStationName: string;
  alightingStopId: string;
  departureAt: TimestampLike;
  busRegistration: string | null;
  amountPaidMinor: number;
  currency: CurrencyCode;
  status: TicketStatus;
  /** Signed opaque QR token (see QrTokenPayload). Contains no PII. */
  qrToken: string;
  qrKid: string;
  boardedAt: TimestampLike | null;
  boardingEventId: string | null;
  reprintCount: number;
  lastPrintedAt: TimestampLike | null;
}

/** trips/{tripId}/boardingEvents/{eventId}. Immutable. */
export interface BoardingEventDoc extends TenantOwned {
  id: string;
  tripId: string;
  ticketId: string | null;
  result: BoardingResult;
  reason: BoardingReason;
  mode: ScanMode;
  scannedByUid: string;
  deviceId: string;
  stopId: string | null;
  /** Device clock at scan time. */
  scannedAt: TimestampLike;
  receivedAt: TimestampLike;
  /** Per-device monotonic sequence for offline events; idempotency key with deviceId. */
  deviceSeq: number | null;
  syncConflict: boolean;
  conflictReason: string | null;
  note: string | null;
}

// ---------------------------------------------------------------- payments & finance

/** payments/{paymentId} */
export interface PaymentDoc extends Audited, TenantOwned {
  id: string;
  paymentReference: string;
  purpose: PaymentPurpose;
  bookingId: string | null;
  parcelId: string | null;
  method: PaymentMethod;
  provider: PaymentProviderId;
  channel: SalesChannel;
  amountMinor: number;
  currency: CurrencyCode;
  status: PaymentStatus;
  payerMsisdn: string | null;
  initiatedByUid: string;
  cashierShiftId: string | null;
  providerTransactionId: string | null;
  failureReason: string | null;
  expiresAt: TimestampLike;
  confirmedAt: TimestampLike | null;
  confirmedVia: 'WEBHOOK' | 'STATUS_QUERY' | 'COUNTER_CASH' | null;
  refundedMinor: number;
  /**
   * Sum of refunds REQUESTED / APPROVED / PROCESSING that are not yet COMPLETED or released.
   * `refundedMinor + refundReservedMinor` never exceeds the amount received (docs/adr/0020).
   * Absent on documents written before the field existed: read as 0.
   */
  refundReservedMinor?: number;
  /**
   * Amount the provider reported as received, in ngwee. Equals `amountMinor` on a normal
   * success; differs on AMOUNT_MISMATCH. Refunds are capped at this value. Absent/null =
   * not yet received (read `amountMinor` for SUCCESSFUL payments written before the field).
   */
  receivedAmountMinor?: number | null;
  /** Set when a verified result could not confirm what it paid for (docs/adr/0020). */
  exceptionReason?: PaymentExceptionReason | null;
  exceptionStatus?: PaymentExceptionStatus | null;
  /** When the provider charge was last requested; an INITIATED payment is charged at most once per retry window. */
  chargeRequestedAt?: TimestampLike | null;
  providerFeeMinor: number;
  /** true when processed by the mock adapter; such payments never exist in production. */
  isMock: boolean;
}

/** payments/{paymentId}/attempts/{attemptId}. Immutable. */
export interface PaymentAttemptDoc {
  paymentId: string;
  operatorId: string;
  action: 'INITIATE' | 'STATUS_QUERY' | 'REFUND';
  provider: PaymentProviderId;
  requestedAt: TimestampLike;
  respondedAt: TimestampLike | null;
  providerRequestId: string | null;
  outcome: 'ACCEPTED' | 'SUCCESS' | 'FAILED' | 'PENDING' | 'ERROR';
  httpStatus: number | null;
  errorCode: string | null;
  /** Provider response with secrets/PII removed. */
  responseRedacted: Record<string, unknown> | null;
  correlationId: string;
}

/** paymentWebhooks/{provider}__{providerEventId}. Immutable after processing. */
export interface PaymentWebhookDoc {
  provider: PaymentProviderId;
  providerEventId: string;
  paymentReference: string | null;
  receivedAt: TimestampLike;
  signatureValid: boolean;
  payloadSha256: string;
  payloadRedacted: Record<string, unknown>;
  processingStatus: 'RECEIVED' | 'PROCESSED' | 'IGNORED' | 'FAILED';
  processedAt: TimestampLike | null;
  error: string | null;
  correlationId: string;
}

/** refunds/{refundId} */
export interface RefundDoc extends Audited, TenantOwned {
  id: string;
  paymentId: string;
  bookingId: string | null;
  parcelId: string | null;
  amountMinor: number;
  currency: CurrencyCode;
  reason: string;
  status: RefundStatus;
  requestedBy: ActorId;
  approvedBy: ActorId | null;
  approvedAt: TimestampLike | null;
  providerRefundId: string | null;
  completedAt: TimestampLike | null;
  failureReason: string | null;
  /** Cash refunds only: the OPEN cashier shift that paid the cash out (payments-payCashRefund). */
  cashierShiftId?: string | null;
}

/** cashierShifts/{shiftId} */
export interface CashierShiftDoc extends Audited, TenantOwned {
  id: string;
  agentUid: string;
  stationId: string;
  status: CashierShiftStatus;
  openedAt: TimestampLike;
  closedAt: TimestampLike | null;
  openingFloatMinor: number;
  /** Server-maintained (FieldValue.increment inside sale transactions). */
  cashSalesMinor: number;
  /** Cash paid out of this drawer for approved refunds; expected cash = float + sales - refunds. */
  cashRefundsMinor?: number;
  mobileMoneySalesMinor: number;
  ticketsSold: number;
  parcelsRegistered: number;
  declaredCashMinor: number | null;
  varianceMinor: number | null;
  reconciledBy: ActorId | null;
  reconciledAt: TimestampLike | null;
  notes: string | null;
}

/** commissionRules/{ruleId}. Immutable; a new version supersedes the old one. */
export interface CommissionRuleDoc extends TenantOwned {
  id: string;
  version: number;
  ticketPercentBp: number;
  bookingFeeMinor: number;
  bookingFeeBorneBy: BookingFeeBorneBy;
  parcelPercentBp: number;
  parcelFixedFeeMinor: number;
  exempt: boolean;
  exemptRouteIds: string[];
  effectiveFrom: TimestampLike;
  effectiveTo: TimestampLike | null;
  supersededBy: string | null;
  createdAt: TimestampLike;
  createdBy: ActorId;
  reason: string;
}

/** ledgerEntries/{entryId}. Append-only; corrections are reversing entries. */
export interface LedgerEntryDoc extends TenantOwned {
  id: string;
  entryType: LedgerEntryType;
  direction: LedgerDirection;
  amountMinor: number;
  currency: CurrencyCode;
  sourceType: 'PAYMENT' | 'REFUND' | 'ADJUSTMENT' | 'SETTLEMENT';
  sourceId: string;
  paymentId: string | null;
  bookingId: string | null;
  parcelId: string | null;
  commissionRuleId: string | null;
  channel: SalesChannel | null;
  paymentMethod: PaymentMethod | null;
  /** Africa/Lusaka date used for daily reports and settlements. */
  businessDate: string;
  reversesEntryId: string | null;
  occurredAt: TimestampLike;
  createdAt: TimestampLike;
  createdBy: ActorId;
  correlationId: string;
}

/** settlementStatements/{statementId} */
export interface SettlementStatementDoc extends Audited, TenantOwned {
  id: string;
  periodStart: string;
  periodEnd: string;
  grossMinor: number;
  commissionMinor: number;
  bookingFeesMinor: number;
  providerFeesMinor: number;
  refundsMinor: number;
  netPayableMinor: number;
  currency: CurrencyCode;
  entryCount: number;
  status: SettlementStatus;
  confirmedBy: ActorId | null;
  confirmedAt: TimestampLike | null;
  externalPaymentReference: string | null;
  csvPath: string | null;
  notes: string | null;
}

// ---------------------------------------------------------------- devices & tracking

/** devices/{deviceId} */
export interface DeviceDoc extends Audited, TenantOwned {
  id: string;
  kind: DeviceKind;
  assignedUid: string | null;
  platform: 'android' | 'ios' | 'web';
  appVersion: string;
  status: RecordStatus;
  lastSeenAt: TimestampLike | null;
  lastBatteryPct: number | null;
}

export interface LocationFix {
  position: GeoPointLike;
  geohash: string;
  speedKph: number | null;
  headingDeg: number | null;
  accuracyM: number | null;
  batteryPct: number | null;
  recordedAt: TimestampLike;
}

/** tripLocations/{tripId}: latest fix; customers subscribe with onSnapshot. */
export interface TripLocationDoc extends TenantOwned, LocationFix {
  tripId: string;
  deviceId: string;
  receivedAt: TimestampLike;
  tripStatus: TripStatus;
  isPublic: boolean;
  distanceRemainingKm: number | null;
  /** Estimate only; never guaranteed. */
  etaAt: TimestampLike | null;
}

/** tripLocations/{tripId}/history/{deviceId}_{recordedAtMs}. Immutable; TTL via expiresAt. */
export interface LocationPointDoc extends TenantOwned, LocationFix {
  tripId: string;
  deviceId: string;
  receivedAt: TimestampLike;
  buffered: boolean;
  expiresAt: TimestampLike;
}

// ---------------------------------------------------------------- parcels

export interface PartyInfo {
  name: string;
  phoneE164: string;
}

/** parcels/{parcelId} */
export interface ParcelDoc extends Audited, TenantOwned {
  id: string;
  trackingNumber: string;
  sender: PartyInfo;
  recipient: PartyInfo;
  originStationId: string;
  destinationStationId: string;
  originCityId: string;
  destinationCityId: string;
  description: string;
  weightGrams: number;
  dimensionsCm: { length: number; width: number; height: number } | null;
  declaredValueMinor: number;
  chargeMinor: number;
  currency: CurrencyCode;
  paymentStatus: ParcelPaymentStatus;
  paymentId: string | null;
  tripId: string | null;
  status: ParcelStatus;
  handlingInstructions: string | null;
  photoPath: string | null;
  externalMerchantReference: string | null;
  /** Signed label QR token. Identifies the parcel; never authorises release. */
  labelToken: string;
  registeredByUid: string;
  registeredAtStationId: string;
  cashierShiftId: string | null;
  lastEventAt: TimestampLike;
  lastStationId: string | null;
  collectedAt: TimestampLike | null;
}

/** parcels/{parcelId}/events/{eventId}. Immutable. */
export interface ParcelEventDoc extends TenantOwned {
  parcelId: string;
  fromStatus: ParcelStatus | null;
  toStatus: ParcelStatus;
  action: ParcelScanAction | 'REGISTER' | 'COLLECT' | 'CANCEL' | 'PAYMENT';
  at: TimestampLike;
  stationId: string | null;
  location: GeoPointLike | null;
  employeeUid: ActorId;
  tripId: string | null;
  deviceId: string | null;
  notes: string | null;
}

/** parcelCollections/{parcelId}: doc id = parcelId makes duplicate collection impossible. Immutable. */
export interface ParcelCollectionDoc extends TenantOwned {
  parcelId: string;
  collectorName: string;
  collectorIdType: 'NRC' | 'PASSPORT' | 'DRIVING_LICENCE' | 'OTHER' | null;
  /** Last 4 characters only. */
  collectorIdLast4: string | null;
  signaturePath: string | null;
  otpVerifiedAt: TimestampLike;
  confirmedByUid: string;
  stationId: string;
  collectedAt: TimestampLike;
}

/** parcelOtps/{parcelId}. Never readable by clients. */
export interface ParcelOtpDoc extends TenantOwned {
  parcelId: string;
  /** HMAC-SHA256(pepper, parcelId + otp), hex. */
  otpHash: string;
  issuedAt: TimestampLike;
  expiresAt: TimestampLike;
  attempts: number;
  lockedAt: TimestampLike | null;
  consumedAt: TimestampLike | null;
  sentToMasked: string;
  /** TTL deletion time (expiresAt + 7 days). */
  ttlAt: TimestampLike;
}

// ---------------------------------------------------------------- platform plumbing

/** notifications/{notificationId} */
export interface NotificationDoc {
  id: string;
  operatorId: string | null;
  template: NotificationTemplate;
  channel: NotificationChannel;
  recipientUid: string | null;
  recipientPhoneE164: string | null;
  variables: Record<string, string>;
  status: NotificationStatus;
  attempts: number;
  nextAttemptAt: TimestampLike | null;
  lastAttemptAt: TimestampLike | null;
  providerMessageId: string | null;
  error: string | null;
  sourceEventId: string;
  createdAt: TimestampLike;
  expiresAt: TimestampLike;
}

/** pushTokens/{sha256(token)} */
export interface PushTokenDoc {
  uid: string;
  token: string;
  platform: 'android' | 'ios' | 'web';
  deviceId: string | null;
  updatedAt: TimestampLike;
  /** TTL deletion time (updatedAt + 270 days). */
  ttlAt: TimestampLike;
}

/** auditLogs/{auditId}. Append-only; mirrored to Cloud Logging. */
export interface AuditLogDoc {
  id: string;
  at: TimestampLike;
  actorUid: ActorId;
  actorRole: Role | 'SYSTEM';
  actorOperatorId: string | null;
  /** Tenant the action affected (null for platform-level resources). */
  operatorId: string | null;
  crossTenant: boolean;
  action: string;
  resourceType: string;
  resourceId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  correlationId: string;
  appCheckVerified: boolean;
}

/** idempotencyKeys/{sha256(uid|scope|key)} */
export interface IdempotencyKeyDoc {
  scope: string;
  uid: string;
  requestSha256: string;
  status: IdempotencyStatus;
  response: unknown;
  errorCode: string | null;
  createdAt: TimestampLike;
  completedAt: TimestampLike | null;
  expiresAt: TimestampLike;
}

/** outboxEvents/{eventId}: written inside business transactions; processed by a trigger. */
export interface OutboxEventDoc {
  id: string;
  type: OutboxEventType;
  operatorId: string | null;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  createdAt: TimestampLike;
  processedAt: TimestampLike | null;
  lastError: string | null;
  correlationId: string;
  /** TTL deletion time; set when PROCESSED (+30 days), null while PENDING or FAILED. */
  expiresAt: TimestampLike | null;
}

/** uniqueKeys/{kind}__{scope}__{normalisedValue} */
export interface UniqueKeyDoc {
  kind: string;
  scope: string;
  value: string;
  ownerCollection: string;
  ownerId: string;
  operatorId: string | null;
  createdAt: TimestampLike;
}

/** rateLimits/{bucketKey} */
export interface RateLimitDoc {
  windowStart: TimestampLike;
  count: number;
  expiresAt: TimestampLike;
}

/** dailyStats/{operatorId|PLATFORM}__{YYYY-MM-DD}. Derived; rebuilt from ledger if needed. */
export interface DailyStatsDoc {
  operatorId: string;
  businessDate: string;
  ticketsSold: number;
  ticketRevenueMinor: number;
  parcelRevenueMinor: number;
  cashMinor: number;
  digitalMinor: number;
  commissionMinor: number;
  refundsMinor: number;
  onlineBookings: number;
  counterBookings: number;
  parcelsRegistered: number;
  paymentsSuccessful: number;
  paymentsFailed: number;
  updatedAt: TimestampLike;
}

/** supportCases/{caseId} (P2, Week 6). */
export interface SupportCaseDoc extends Audited {
  id: string;
  operatorId: string | null;
  subject: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  relatedType: 'BOOKING' | 'PAYMENT' | 'PARCEL' | 'TRIP' | 'OTHER';
  relatedId: string | null;
  assignedTo: string | null;
  notes: { at: TimestampLike; by: ActorId; text: string }[];
}

export interface QrPublicKey {
  kid: string;
  algorithm: 'Ed25519';
  /** SPKI public key, base64url (raw 32-byte key also accepted by crew app). */
  publicKey: string;
  status: 'ACTIVE' | 'VERIFY_ONLY' | 'REVOKED';
  activatedAt: TimestampLike;
}

/** config/qrPublicKeys */
export interface QrPublicKeysDoc {
  activeKid: string;
  keys: QrPublicKey[];
  updatedAt: TimestampLike;
}

/** config/platformSettings */
export interface PlatformSettingsDoc {
  appName: string;
  seatHoldMinutes: number;
  maxSeatsPerBooking: number;
  maxActiveHoldsPerUser: number;
  enabledPaymentProviders: PaymentProviderId[];
  updatedAt: TimestampLike;
  updatedBy: ActorId;
}
