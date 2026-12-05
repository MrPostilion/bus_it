/**
 * Fixtures for Firestore/Storage rules tests: personas (token claims + users docs),
 * tenant/public/server-only seed documents and environment helpers.
 *
 * World:
 *   opA, opB  ACTIVE operators (two tenants for isolation tests)
 *   opS       SUSPENDED operator (staff keep read access; uploads of new evidence restricted)
 *   opD       DEACTIVATED operator (staff lose all access)
 *   opP       PENDING_APPROVAL operator (no access)
 *
 * Emulator hosts come from FIRESTORE_EMULATOR_HOST / FIREBASE_STORAGE_EMULATOR_HOST (set by
 * `firebase emulators:exec`), falling back to the ports in firebase.json.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
  type TokenOptions,
} from '@firebase/rules-unit-testing';

export const PROJECT_ID = 'demo-bus-it';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function hostPort(envVar: string, fallbackPort: number): { host: string; port: number } {
  const raw = process.env[envVar];
  if (raw) {
    const idx = raw.lastIndexOf(':');
    return { host: raw.slice(0, idx), port: Number(raw.slice(idx + 1)) };
  }
  return { host: '127.0.0.1', port: fallbackPort };
}

export async function createEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(`${REPO_ROOT}firestore.rules`, 'utf8'),
      ...hostPort('FIRESTORE_EMULATOR_HOST', 8080),
    },
    storage: {
      rules: readFileSync(`${REPO_ROOT}storage.rules`, 'utf8'),
      ...hostPort('FIREBASE_STORAGE_EMULATOR_HOST', 9199),
    },
  });
}

// ------------------------------------------------------------------ roles & operators

export const OPERATOR_ROLES = [
  'OPERATOR_ADMIN',
  'OPERATOR_MANAGER',
  'TICKET_AGENT',
  'PARCEL_AGENT',
  'DRIVER',
  'CONDUCTOR',
] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];
export type PlatformRole = 'PLATFORM_SUPER_ADMIN' | 'PLATFORM_SUPPORT';
export type AnyRole = OperatorRole | PlatformRole | 'CUSTOMER';

const MFA_ROLES: readonly AnyRole[] = [
  'PLATFORM_SUPER_ADMIN',
  'PLATFORM_SUPPORT',
  'OPERATOR_ADMIN',
  'OPERATOR_MANAGER',
];

export const OP_A = 'opA';
export const OP_B = 'opB';
export const OP_SUSPENDED = 'opS';
export const OP_DEACTIVATED = 'opD';
export const OP_PENDING = 'opP';

const OPERATOR_STATUS: Record<string, string> = {
  [OP_A]: 'ACTIVE',
  [OP_B]: 'ACTIVE',
  [OP_SUSPENDED]: 'SUSPENDED',
  [OP_DEACTIVATED]: 'DEACTIVATED',
  [OP_PENDING]: 'PENDING_APPROVAL',
};

// ------------------------------------------------------------------ personas

export interface Persona {
  uid: string;
  /** Custom claims in the ID token; null = no custom claims (customer). */
  claims: { role?: string; operatorId?: string; cv?: number } | null;
  /** users/{uid} doc to seed; null = no users doc. */
  userDoc: Record<string, unknown> | null;
  /** Signed in with a second factor. */
  mfa: boolean;
  phone?: string;
}

export const staffUid = (role: OperatorRole, op: string): string => `${role.toLowerCase()}_${op}`;

function staffPersona(role: OperatorRole, op: string): Persona {
  const uid = staffUid(role, op);
  return {
    uid,
    claims: { role, operatorId: op, cv: 1 },
    userDoc: { uid, role, operatorId: op, status: 'ACTIVE', claimsVersion: 1 },
    mfa: MFA_ROLES.includes(role),
  };
}

function platformPersona(uid: string, role: PlatformRole): Persona {
  return {
    uid,
    claims: { role, cv: 1 },
    userDoc: { uid, role, operatorId: null, status: 'ACTIVE', claimsVersion: 1 },
    mfa: true,
  };
}

function customerPersona(uid: string, phone: string): Persona {
  return {
    uid,
    claims: null,
    userDoc: { uid, role: 'CUSTOMER', operatorId: null, status: 'ACTIVE', claimsVersion: 0 },
    mfa: false,
    phone,
  };
}

/** staff[op][role] for every operator and operator role. */
export const staff: Record<string, Record<OperatorRole, Persona>> = Object.fromEntries(
  Object.keys(OPERATOR_STATUS).map((op) => [
    op,
    Object.fromEntries(OPERATOR_ROLES.map((r) => [r, staffPersona(r, op)])) as Record<
      OperatorRole,
      Persona
    >,
  ]),
);

const must = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(`fixture missing: ${what}`);
  return v;
};
export const staffOf = (op: string, role: OperatorRole): Persona =>
  must(must(staff[op], op)[role], `${op}/${role}`);

export const personas = {
  superAdmin: platformPersona('super_admin', 'PLATFORM_SUPER_ADMIN'),
  support: platformPersona('support', 'PLATFORM_SUPPORT'),
  customer1: customerPersona('customer_1', '+260971000001'),
  customer2: customerPersona('customer_2', '+260971000002'),
  /** Conductor of opA NOT assigned to the public trip. */
  conductorA2: {
    ...staffPersona('CONDUCTOR', OP_A),
    uid: 'conductor2_opA',
    userDoc: {
      uid: 'conductor2_opA',
      role: 'CONDUCTOR',
      operatorId: OP_A,
      status: 'ACTIVE',
      claimsVersion: 1,
    },
  } satisfies Persona,
  /** Valid-looking staff claims but no users doc. */
  noUserDocAdminA: {
    uid: 'ghost_admin_opA',
    claims: { role: 'OPERATOR_ADMIN', operatorId: OP_A, cv: 1 },
    userDoc: null,
    mfa: true,
  } satisfies Persona,
  /** Token cv 1, users doc claimsVersion 2 (role changed / revoked, token not refreshed). */
  staleManagerA: {
    uid: 'stale_manager_opA',
    claims: { role: 'OPERATOR_MANAGER', operatorId: OP_A, cv: 1 },
    userDoc: {
      uid: 'stale_manager_opA',
      role: 'OPERATOR_MANAGER',
      operatorId: OP_A,
      status: 'ACTIVE',
      claimsVersion: 2,
    },
    mfa: true,
  } satisfies Persona,
  /** users doc DEACTIVATED but token still valid. */
  deactivatedAgentA: {
    uid: 'deactivated_agent_opA',
    claims: { role: 'TICKET_AGENT', operatorId: OP_A, cv: 1 },
    userDoc: {
      uid: 'deactivated_agent_opA',
      role: 'TICKET_AGENT',
      operatorId: OP_A,
      status: 'DEACTIVATED',
      claimsVersion: 1,
    },
    mfa: false,
  } satisfies Persona,
  /** Token claims opA but users doc says opB (moved tenant, token not refreshed). */
  movedAgentA: {
    uid: 'moved_agent',
    claims: { role: 'TICKET_AGENT', operatorId: OP_A, cv: 1 },
    userDoc: {
      uid: 'moved_agent',
      role: 'TICKET_AGENT',
      operatorId: OP_B,
      status: 'ACTIVE',
      claimsVersion: 1,
    },
    mfa: false,
  } satisfies Persona,
  /** Operator role claim without operatorId. */
  agentNoOperator: {
    uid: 'agent_no_op',
    claims: { role: 'TICKET_AGENT', cv: 1 },
    userDoc: {
      uid: 'agent_no_op',
      role: 'TICKET_AGENT',
      operatorId: null,
      status: 'ACTIVE',
      claimsVersion: 1,
    },
    mfa: false,
  } satisfies Persona,
  /** Platform role that (wrongly) carries an operatorId claim. */
  platformWithOperator: {
    uid: 'platform_with_op',
    claims: { role: 'PLATFORM_SUPER_ADMIN', operatorId: OP_A, cv: 1 },
    userDoc: {
      uid: 'platform_with_op',
      role: 'PLATFORM_SUPER_ADMIN',
      operatorId: OP_A,
      status: 'ACTIVE',
      claimsVersion: 1,
    },
    mfa: true,
  } satisfies Persona,
  /** Unknown role string. */
  unknownRole: {
    uid: 'unknown_role',
    claims: { role: 'ROOT', operatorId: OP_A, cv: 1 },
    userDoc: {
      uid: 'unknown_role',
      role: 'ROOT',
      operatorId: OP_A,
      status: 'ACTIVE',
      claimsVersion: 1,
    },
    mfa: true,
  } satisfies Persona,
} as const;

export const ALL_PERSONAS: Persona[] = [
  ...Object.values(staff).flatMap((byRole) => Object.values(byRole)),
  ...Object.values(personas),
];

/** Builds the ID-token options for a persona. `mfa` overrides the persona default. */
export function tokenFor(p: Persona, opts: { mfa?: boolean } = {}): TokenOptions {
  const mfa = opts.mfa ?? p.mfa;
  const token: Record<string, unknown> = { ...(p.claims ?? {}) };
  if (p.phone) token.phone_number = p.phone;
  token.firebase = mfa
    ? { sign_in_provider: 'password', sign_in_second_factor: 'totp' }
    : { sign_in_provider: p.phone ? 'phone' : 'password' };
  return token as TokenOptions;
}

export function ctxAs(
  env: RulesTestEnvironment,
  p: Persona,
  opts: { mfa?: boolean } = {},
): RulesTestContext {
  return env.authenticatedContext(p.uid, tokenFor(p, opts));
}

export function anon(env: RulesTestEnvironment): RulesTestContext {
  return env.unauthenticatedContext();
}

// ------------------------------------------------------------------ seed documents

const now = new Date('2026-12-04T08:00:00Z');
const later = new Date('2026-12-05T06:00:00Z');

export const TRIP_PUBLIC = (op: string): string => `tripPub_${op}`;
export const TRIP_DRAFT = (op: string): string => `tripDraft_${op}`;

/**
 * Tenant documents per operator. Keys are document paths. Owner-linked docs in opA point at
 * customer_1; in opB at customer_2.
 */
export function tenantDocs(op: string): Record<string, Record<string, unknown>> {
  const customer = op === OP_B ? personas.customer2.uid : personas.customer1.uid;
  const driver = staffUid('DRIVER', op);
  const conductor = staffUid('CONDUCTOR', op);
  const ticketAgent = staffUid('TICKET_AGENT', op);
  const pub = TRIP_PUBLIC(op);
  const draft = TRIP_DRAFT(op);
  const base = { operatorId: op };
  return {
    [`operators/${op}`]: { id: op, name: `Operator ${op}`, status: OPERATOR_STATUS[op] },
    // A staff users doc that no test persona signs in as (avoids self-read in matrices).
    [`users/employee_${op}`]: {
      uid: `employee_${op}`,
      role: 'DRIVER',
      operatorId: op,
      status: 'ACTIVE',
      claimsVersion: 1,
      phoneE164: '+260971000009',
    },
    [`operatorEmployees/${staffUid('DRIVER', op)}`]: {
      ...base,
      uid: driver,
      role: 'DRIVER',
      displayName: 'Driver',
    },
    [`seatLayouts/layout_${op}`]: { ...base, name: 'Standard 60', seatCount: 60 },
    [`buses/bus_${op}`]: { ...base, registrationNumber: `ABC ${op}`, status: 'ACTIVE' },
    [`routes/route_${op}`]: { ...base, code: 'LSKNDL', status: 'ACTIVE' },
    [`trips/${pub}`]: {
      ...base,
      id: pub,
      status: 'SCHEDULED',
      isPublic: true,
      crewUids: [driver, conductor],
      departureAt: later,
      searchKeys: [`lusaka__ndola__2026-12-05`],
    },
    [`trips/${draft}`]: {
      ...base,
      id: draft,
      status: 'DRAFT',
      isPublic: false,
      crewUids: [driver, conductor],
      departureAt: later,
      searchKeys: [],
    },
    [`trips/${pub}/seats/1A`]: { ...base, tripId: pub, seatLabel: '1A', status: 'AVAILABLE' },
    [`trips/${draft}/seats/1A`]: { ...base, tripId: draft, seatLabel: '1A', status: 'AVAILABLE' },
    [`trips/${pub}/tripEvents/ev1`]: { ...base, tripId: pub, type: 'STATUS_CHANGED', at: now },
    [`trips/${pub}/boardingEvents/be1`]: { ...base, tripId: pub, result: 'GREEN', receivedAt: now },
    [`scheduleLocks/BUS__bus_${op}`]: {
      ...base,
      resourceType: 'BUS',
      resourceId: `bus_${op}`,
      version: 1,
    },
    [`seatHolds/hold_${op}`]: { ...base, holderUid: customer, tripId: pub, status: 'ACTIVE' },
    [`seatHolds/holdAgent_${op}`]: {
      ...base,
      holderUid: ticketAgent,
      tripId: pub,
      status: 'ACTIVE',
    },
    [`bookings/bk_${op}`]: {
      ...base,
      customerUid: customer,
      tripId: pub,
      status: 'CONFIRMED',
      departureAt: later,
      contact: { name: 'Jane', phoneE164: '+260971000001' },
    },
    [`bookings/bkCounter_${op}`]: {
      ...base,
      customerUid: null,
      agentUid: ticketAgent,
      status: 'CONFIRMED',
      departureAt: later,
    },
    [`tickets/tk_${op}`]: {
      ...base,
      customerUid: customer,
      tripId: pub,
      status: 'ISSUED',
      departureAt: later,
      qrToken: 'BIT1.x.y',
    },
    [`tickets/tkCounter_${op}`]: {
      ...base,
      customerUid: null,
      tripId: pub,
      status: 'ISSUED',
      departureAt: later,
      qrToken: 'BIT1.a.b',
    },
    [`payments/pay_${op}`]: {
      ...base,
      initiatedByUid: customer,
      status: 'SUCCESSFUL',
      amountMinor: 25000,
      createdAt: now,
    },
    [`payments/pay_${op}/attempts/att1`]: { ...base, paymentId: `pay_${op}`, action: 'INITIATE' },
    [`refunds/rf_${op}`]: { ...base, paymentId: `pay_${op}`, status: 'REQUESTED', createdAt: now },
    [`cashierShifts/shift_${op}`]: {
      ...base,
      agentUid: ticketAgent,
      status: 'OPEN',
      openedAt: now,
    },
    [`commissionRules/cr_${op}`]: { ...base, ticketPercentBp: 300 },
    [`ledgerEntries/le_${op}`]: { ...base, entryType: 'GROSS_RECEIPT', amountMinor: 25000 },
    [`settlementStatements/st_${op}`]: { ...base, status: 'DRAFT' },
    [`dailyStats/${op}__2026-12-04`]: { ...base, businessDate: '2026-12-04', ticketsSold: 1 },
    [`devices/dev_${op}`]: { ...base, kind: 'CREW_PHONE', status: 'ACTIVE' },
    [`tripLocations/${pub}`]: {
      ...base,
      tripId: pub,
      isPublic: true,
      geohash: 'kv7h',
      recordedAt: now,
    },
    [`tripLocations/${draft}`]: {
      ...base,
      tripId: draft,
      isPublic: false,
      geohash: 'kv7h',
      recordedAt: now,
    },
    [`tripLocations/${pub}/history/dev_${op}_1`]: { ...base, tripId: pub, recordedAt: now },
    [`parcels/pc_${op}`]: {
      ...base,
      trackingNumber: `TRK${op}`,
      status: 'ACCEPTED',
      tripId: pub,
      sender: { name: 'S', phoneE164: '+260971000003' },
      recipient: { name: 'R', phoneE164: '+260971000004' },
      lastEventAt: now,
    },
    [`parcels/pc_${op}/events/pe1`]: {
      ...base,
      parcelId: `pc_${op}`,
      toStatus: 'ACCEPTED',
      at: now,
    },
    [`parcels/pc_${op}/parcelEvents/pe1`]: {
      ...base,
      parcelId: `pc_${op}`,
      status: 'ACCEPTED',
      at: now,
    },
    [`parcelCollections/pc_${op}`]: { ...base, parcelId: `pc_${op}`, collectorName: 'R' },
    [`parcelOtps/pc_${op}`]: { ...base, parcelId: `pc_${op}`, otpHash: 'deadbeef' },
    [`notifications/n_${op}`]: {
      operatorId: op,
      recipientUid: customer,
      channel: 'PUSH',
      createdAt: now,
    },
    [`auditLogs/audit_${op}`]: { operatorId: op, action: 'fleet.createBus', at: now },
    [`outboxEvents/ob_${op}`]: { operatorId: op, type: 'BOOKING_CONFIRMED', status: 'PENDING' },
    [`uniqueKeys/busReg__global__ABC${op.toUpperCase()}`]: { kind: 'busReg', operatorId: op },
  };
}

export function globalDocs(): Record<string, Record<string, unknown>> {
  return {
    'cities/lusaka': { id: 'lusaka', name: 'Lusaka', status: 'ACTIVE', isPopular: true },
    'stations/st_intercity': {
      id: 'st_intercity',
      name: 'Intercity',
      operatorId: null,
      status: 'ACTIVE',
    },
    'config/platformSettings': { appName: 'Bus-It', seatHoldMinutes: 10 },
    'config/qrPublicKeys': { activeKid: 'k1', keys: [] },
    'config/secretStuff': { note: 'not readable' },
    'paymentWebhooks/MOCK__evt1': { provider: 'MOCK', providerEventId: 'evt1' },
    'supportCases/case1': { operatorId: OP_A, subject: 'x', status: 'OPEN' },
    'idempotencyKeys/abc': { uid: personas.customer1.uid, scope: 'holdSeats' },
    'rateLimits/trackParcel__ip__h': { count: 1 },
    'pushTokens/tokhash': { uid: personas.customer1.uid, token: 'fcm-token' },
    'dailyStats/PLATFORM__2026-12-04': { operatorId: 'PLATFORM', businessDate: '2026-12-04' },
  };
}

/** Seeds every fixture with rules disabled. Clears Firestore first. */
export async function seed(env: RulesTestEnvironment): Promise<void> {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const writes: Promise<unknown>[] = [];
    for (const p of ALL_PERSONAS) {
      if (p.userDoc) writes.push(db.doc(`users/${p.uid}`).set(p.userDoc));
    }
    for (const op of Object.keys(OPERATOR_STATUS)) {
      for (const [path, data] of Object.entries(tenantDocs(op)))
        writes.push(db.doc(path).set(data));
    }
    for (const [path, data] of Object.entries(globalDocs())) writes.push(db.doc(path).set(data));
    await Promise.all(writes);
  });
}
