/**
 * Generator: platform staff, operator employees (every operator role), a few customers,
 * `users/{uid}` docs and the matching Auth-emulator users with claims `{role, operatorId, cv}`.
 */
import {
  Collections,
  Role,
  UniqueKeyKind,
  type OperatorEmployeeDoc,
  type UserDoc,
} from '@bus-it/shared';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_PASSWORD,
  audited,
  fakeName,
  fakePhone,
  putTop,
  type SeedContext,
} from '../support.js';
import { stationIdFor } from './cities.js';
import { OPERATOR_SPECS } from './operators.js';
import { putUniqueKey } from './unique-keys.js';

export const CLAIMS_VERSION = 1;

/** Roles seeded per operator and how many of each. */
const OPERATOR_STAFF: ReadonlyArray<{ role: Role; slug: string; count: number }> = [
  { role: Role.OPERATOR_ADMIN, slug: 'admin', count: 1 },
  { role: Role.OPERATOR_MANAGER, slug: 'manager', count: 1 },
  { role: Role.TICKET_AGENT, slug: 'ticket', count: 2 },
  { role: Role.PARCEL_AGENT, slug: 'parcel', count: 1 },
  { role: Role.DRIVER, slug: 'driver', count: 3 },
  { role: Role.CONDUCTOR, slug: 'conductor', count: 3 },
];
/** Crew sign in with phone OTP (ADR 0005); everyone else with email + password. */
const PHONE_ROLES: readonly Role[] = [Role.DRIVER, Role.CONDUCTOR];

export const employeeUid = (opKey: string, slug: string, n: number): string =>
  `u-${opKey}-${slug}-${n}`;
export const crewUids = (opKey: string, slug: 'driver' | 'conductor'): string[] =>
  [1, 2, 3].map((n) => employeeUid(opKey, slug, n));

let nameCursor = 0;
let phoneCursor = 100;

function userDoc(
  uid: string,
  role: Role,
  operatorId: string | null,
  displayName: string,
  phone: string | null,
  email: string | null,
): UserDoc {
  return {
    uid,
    role,
    operatorId,
    status: 'ACTIVE',
    displayName,
    phoneE164: phone,
    email,
    claimsVersion: CLAIMS_VERSION,
    permissionGrants: [],
    permissionRevokes: [],
    // The Auth emulator has no TOTP. Real MFA enrolment is a manual step in dev/staging.
    mfaEnrolled: false,
    lastSeenAt: null,
    ...audited(),
  };
}

export function generateEmployees(ctx: SeedContext): void {
  nameCursor = 0;
  phoneCursor = 100;

  // Platform staff
  for (const [uid, role, slug] of [
    ['u-platform-admin', Role.PLATFORM_SUPER_ADMIN, 'platform.admin'],
    ['u-platform-support', Role.PLATFORM_SUPPORT, 'platform.support'],
  ] as const) {
    const email = `${slug}@${DEMO_EMAIL_DOMAIN}`;
    const name = fakeName(nameCursor++);
    putTop(ctx, Collections.USERS, uid, userDoc(uid, role, null, name, null, email));
    ctx.authUsers.push({
      uid,
      email,
      phoneNumber: null,
      displayName: name,
      password: DEMO_PASSWORD,
      claims: { role, operatorId: null, cv: CLAIMS_VERSION },
    });
  }

  // Operator employees
  for (const op of OPERATOR_SPECS) {
    let empNo = 1;
    for (const staff of OPERATOR_STAFF) {
      for (let n = 1; n <= staff.count; n++) {
        const uid = employeeUid(op.key, staff.slug, n);
        const name = fakeName(nameCursor++);
        const usesPhone = PHONE_ROLES.includes(staff.role);
        const phone = fakePhone(phoneCursor++);
        const email = usesPhone ? null : `${staff.slug}${n}.${op.key}@${DEMO_EMAIL_DOMAIN}`;
        const employeeNumber = `E${String(empNo++).padStart(3, '0')}`;

        const user = userDoc(uid, staff.role, op.id, name, phone, email);
        putTop(ctx, Collections.USERS, uid, user);
        const employee: OperatorEmployeeDoc = {
          uid,
          operatorId: op.id,
          role: staff.role,
          displayName: name,
          employeeNumber,
          phoneE164: phone,
          email,
          homeStationId: stationIdFor(op.homeCityId),
          status: 'ACTIVE',
          deactivatedAt: null,
          deactivatedBy: null,
          deactivationReason: null,
          ...audited(),
        };
        putTop(ctx, Collections.OPERATOR_EMPLOYEES, uid, employee);
        putUniqueKey(
          ctx,
          UniqueKeyKind.EMPLOYEE_NUMBER,
          op.id,
          employeeNumber,
          Collections.OPERATOR_EMPLOYEES,
          uid,
          op.id,
        );
        ctx.authUsers.push({
          uid,
          email,
          phoneNumber: usesPhone ? phone : null,
          displayName: name,
          password: usesPhone ? null : DEMO_PASSWORD,
          claims: { role: staff.role, operatorId: op.id, cv: CLAIMS_VERSION },
        });
      }
    }
  }

  // Customers (no claims = CUSTOMER, ADR 0005). Docs normally appear lazily via auth-getMyProfile.
  for (let n = 1; n <= 5; n++) {
    const uid = `u-customer-${n}`;
    const name = fakeName(nameCursor++);
    const phone = fakePhone(phoneCursor++);
    putTop(ctx, Collections.USERS, uid, userDoc(uid, Role.CUSTOMER, null, name, phone, null));
    ctx.authUsers.push({
      uid,
      email: null,
      phoneNumber: phone,
      displayName: name,
      password: null,
      claims: null,
    });
  }
}
