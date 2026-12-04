/**
 * Firestore collection names. Never hard-code collection strings elsewhere.
 * Top-level collections carry `operatorId` where tenant-owned (docs/adr/0005).
 * See docs/DATABASE_SCHEMA.md for fields, ids, access and indexes.
 */
export const Collections = {
  USERS: 'users',
  OPERATORS: 'operators',
  OPERATOR_EMPLOYEES: 'operatorEmployees',
  CITIES: 'cities',
  STATIONS: 'stations',
  SEAT_LAYOUTS: 'seatLayouts',
  BUSES: 'buses',
  ROUTES: 'routes',
  TRIPS: 'trips',
  SEAT_HOLDS: 'seatHolds',
  BOOKINGS: 'bookings',
  TICKETS: 'tickets',
  PAYMENTS: 'payments',
  PAYMENT_WEBHOOKS: 'paymentWebhooks',
  REFUNDS: 'refunds',
  CASHIER_SHIFTS: 'cashierShifts',
  DEVICES: 'devices',
  TRIP_LOCATIONS: 'tripLocations',
  PARCELS: 'parcels',
  PARCEL_COLLECTIONS: 'parcelCollections',
  PARCEL_OTPS: 'parcelOtps',
  COMMISSION_RULES: 'commissionRules',
  LEDGER_ENTRIES: 'ledgerEntries',
  SETTLEMENT_STATEMENTS: 'settlementStatements',
  NOTIFICATIONS: 'notifications',
  PUSH_TOKENS: 'pushTokens',
  AUDIT_LOGS: 'auditLogs',
  IDEMPOTENCY_KEYS: 'idempotencyKeys',
  OUTBOX_EVENTS: 'outboxEvents',
  UNIQUE_KEYS: 'uniqueKeys',
  SCHEDULE_LOCKS: 'scheduleLocks',
  RATE_LIMITS: 'rateLimits',
  DAILY_STATS: 'dailyStats',
  SUPPORT_CASES: 'supportCases',
  CONFIG: 'config',
} as const;
export type CollectionName = (typeof Collections)[keyof typeof Collections];

/** Subcollection names (parent noted in comment). */
export const Subcollections = {
  /** trips/{tripId}/seats/{seatLabel} */
  TRIP_SEATS: 'seats',
  /** trips/{tripId}/tripEvents/{eventId} (unique name so collection-group queries do not mix) */
  TRIP_EVENTS: 'tripEvents',
  /** trips/{tripId}/boardingEvents/{eventId} */
  BOARDING_EVENTS: 'boardingEvents',
  /** payments/{paymentId}/attempts/{attemptId} */
  PAYMENT_ATTEMPTS: 'attempts',
  /** tripLocations/{tripId}/history/{pointId} */
  LOCATION_HISTORY: 'history',
  /** parcels/{parcelId}/parcelEvents/{eventId} (unique name so collection-group queries do not mix) */
  PARCEL_EVENTS: 'parcelEvents',
} as const;
export type SubcollectionName = (typeof Subcollections)[keyof typeof Subcollections];

/** Well-known documents in the `config` collection. */
export const ConfigDocs = {
  /** Public Ed25519 keys for QR/manifest verification: { keys: [{kid, publicKey, status}] }. */
  QR_PUBLIC_KEYS: 'qrPublicKeys',
  /** Platform-wide settings (hold duration, booking limits). */
  PLATFORM_SETTINGS: 'platformSettings',
} as const;

/**
 * Kinds of uniqueness keys stored in `uniqueKeys/{kind}__{scope}__{value}`.
 * A key doc is created inside the same transaction as the owning document and deleted
 * (or re-pointed) only in a transaction that also changes the owner.
 */
export const UniqueKeyKind = {
  /** Bus registration plate, global (a plate cannot belong to two operators). */
  BUS_REGISTRATION: 'busReg',
  /** Fleet number, scoped per operator. */
  FLEET_NUMBER: 'fleetNo',
  OPERATOR_SLUG: 'operatorSlug',
  OPERATOR_REGISTRATION_NUMBER: 'operatorRegNo',
  STATION_CODE: 'stationCode',
  ROUTE_CODE: 'routeCode',
  BOOKING_REFERENCE: 'bookingRef',
  TICKET_NUMBER: 'ticketNo',
  PAYMENT_REFERENCE: 'paymentRef',
  PARCEL_TRACKING_NUMBER: 'parcelTrk',
  /** One OPEN cashier shift per user. */
  OPEN_CASHIER_SHIFT: 'openShift',
  EMPLOYEE_NUMBER: 'employeeNo',
} as const;
export type UniqueKeyKind = (typeof UniqueKeyKind)[keyof typeof UniqueKeyKind];

/** Scope token for globally unique keys. */
export const GLOBAL_SCOPE = 'global';

/** Normalise a value for a uniqueness key: uppercase, strip whitespace and separators. */
export function normaliseUniqueValue(value: string): string {
  return value
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s\-_./]+/g, '');
}

/** Builds the doc id for `uniqueKeys`. Firestore ids cannot contain '/'. */
export function uniqueKeyId(kind: UniqueKeyKind, scope: string, value: string): string {
  const v = normaliseUniqueValue(value);
  if (!v) throw new Error('uniqueKeyId: empty value');
  return `${kind}__${scope}__${v}`;
}
