/** Seed helpers for service tests. */
import type { Role } from '@bus-it/shared';
import {
  CashierShiftStatus,
  Collections,
  OperatorStatus,
  RecordStatus,
  UserStatus,
  type CashierShiftDoc,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type StationDoc,
  type UserDoc,
} from '@bus-it/shared';
import { Instant, GeoValue } from '../../src/lib/store.js';
import type { MemoryStore } from './memory.js';

const T = new Instant(Date.parse('2026-01-01T00:00:00Z'));
const audited = {
  schemaVersion: 1,
  createdAt: T,
  createdBy: 'seed',
  updatedAt: T,
  updatedBy: 'seed',
};

export function seedOperator(
  store: MemoryStore,
  id: string,
  status: OperatorStatus = OperatorStatus.ACTIVE,
): OperatorDoc {
  const doc: OperatorDoc = {
    id,
    name: `Operator ${id}`,
    tradingName: null,
    slug: `op-${id}`,
    registrationNumber: `REG-${id}`,
    tpin: null,
    roadServicePermitNumber: null,
    contactEmail: `${id}@example.test`,
    contactPhoneE164: '+260971234567',
    physicalAddress: 'Lusaka',
    logoPath: null,
    status,
    statusReason: null,
    approvedAt: null,
    approvedBy: null,
    activeCommissionRuleId: null,
    settings: {
      bookingOpenDaysAhead: 60,
      onlineBookingCloseMinutes: 30,
      counterBookingCloseMinutes: 5,
      supportPhoneE164: null,
    },
    ...audited,
  };
  store.seed(Collections.OPERATORS, id, doc);
  return doc;
}

export function seedStaff(
  store: MemoryStore,
  uid: string,
  role: Role,
  operatorId: string,
  opts: { status?: UserStatus; cv?: number; displayName?: string } = {},
): void {
  const status = opts.status ?? UserStatus.ACTIVE;
  const user: UserDoc = {
    uid,
    role,
    operatorId,
    status,
    displayName: opts.displayName ?? uid,
    phoneE164: null,
    email: `${uid}@example.test`,
    claimsVersion: opts.cv ?? 1,
    permissionGrants: [],
    permissionRevokes: [],
    mfaEnrolled: false,
    lastSeenAt: null,
    ...audited,
  };
  const emp: OperatorEmployeeDoc = {
    uid,
    operatorId,
    role,
    displayName: user.displayName,
    employeeNumber: null,
    phoneE164: null,
    email: user.email,
    homeStationId: null,
    status,
    deactivatedAt: null,
    deactivatedBy: null,
    deactivationReason: null,
    ...audited,
  };
  store.seed(Collections.USERS, uid, user);
  store.seed(Collections.OPERATOR_EMPLOYEES, uid, emp);
}

export function seedCity(store: MemoryStore, id: string): void {
  store.seed(Collections.CITIES, id, {
    id,
    name: id,
    province: 'P',
    countryCode: 'ZM',
    location: new GeoValue(-15.4, 28.3),
    geohash: 'kfuvx',
    isPopular: true,
    status: RecordStatus.ACTIVE,
    ...audited,
  });
}

export function seedStation(
  store: MemoryStore,
  id: string,
  cityId: string,
  operatorId: string | null,
  status: RecordStatus = RecordStatus.ACTIVE,
): void {
  const doc: StationDoc = {
    id,
    code: id.toUpperCase(),
    name: id,
    cityId,
    operatorId,
    address: 'addr',
    location: new GeoValue(-15.4, 28.3),
    geohash: 'kfuvx',
    isBoardingPoint: true,
    isParcelCounter: false,
    status,
    ...audited,
  };
  store.seed(Collections.STATIONS, id, doc);
}

/** An OPEN cashier shift for `agentUid` (counter cash sales and cash parcels need one). */
export function seedOpenShift(
  store: MemoryStore,
  id: string,
  agentUid: string,
  operatorId: string,
  over: Partial<CashierShiftDoc> = {},
): CashierShiftDoc {
  const doc: CashierShiftDoc = {
    id,
    operatorId,
    agentUid,
    stationId: 'st-lsk',
    status: CashierShiftStatus.OPEN,
    openedAt: T,
    closedAt: null,
    openingFloatMinor: 0,
    cashSalesMinor: 0,
    cashRefundsMinor: 0,
    mobileMoneySalesMinor: 0,
    ticketsSold: 0,
    parcelsRegistered: 0,
    declaredCashMinor: null,
    varianceMinor: null,
    reconciledBy: null,
    reconciledAt: null,
    notes: null,
    ...audited,
    ...over,
  };
  store.seed(Collections.CASHIER_SHIFTS, id, doc);
  return doc;
}
