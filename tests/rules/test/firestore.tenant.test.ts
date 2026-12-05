/**
 * Tenant isolation (AC-15, NFR-SEC-001, NFR-TEST-003): for every tenant collection,
 *  - staff of the owning operator read it iff their role is a reader,
 *  - staff of ANOTHER operator never read it (get or list),
 *  - list queries must carry the operatorId filter,
 *  - platform roles read it iff the schema allows,
 *  - customers who do not own it and anonymous users never read it.
 */
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  anon,
  ctxAs,
  createEnv,
  OP_A,
  OP_B,
  OPERATOR_ROLES,
  personas,
  seed,
  staffOf,
  staffUid,
  TRIP_DRAFT,
  TRIP_PUBLIC,
  type OperatorRole,
} from '../src/fixtures.js';
import { getDoc, listDocs, type Filter } from '../src/helpers.js';

const ALL: readonly OperatorRole[] = OPERATOR_ROLES;
const MGMT: readonly OperatorRole[] = ['OPERATOR_ADMIN', 'OPERATOR_MANAGER'];
const ADMIN: readonly OperatorRole[] = ['OPERATOR_ADMIN'];
const OFFICE_BOOKING: readonly OperatorRole[] = [...MGMT, 'TICKET_AGENT'];
const OFFICE_PAYMENT: readonly OperatorRole[] = [...MGMT, 'TICKET_AGENT', 'PARCEL_AGENT'];
const PARCEL: readonly OperatorRole[] = [...MGMT, 'PARCEL_AGENT'];

interface TenantCase {
  name: string;
  /** Document of tenant `op`. */
  doc: (op: string) => string;
  /** Collection to list for tenant `op`. */
  coll: (op: string) => string;
  /**
   * Filters the client must send when listing tenant `op` as `role`. Top-level tenant
   * collections need operatorId; subcollections are authorised via the parent (none).
   */
  filters?: (op: string, role: OperatorRole) => Filter[];
  readers: readonly OperatorRole[];
  platform: boolean;
}

const byOperator = (op: string): Filter[] => [['operatorId', op]];

const CASES: TenantCase[] = [
  {
    name: 'users (staff docs)',
    doc: (op) => `users/employee_${op}`,
    coll: () => 'users',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'operatorEmployees',
    doc: (op) => `operatorEmployees/${staffUid('DRIVER', op)}`,
    coll: () => 'operatorEmployees',
    filters: byOperator,
    readers: ALL,
    platform: true,
  },
  {
    name: 'seatLayouts',
    doc: (op) => `seatLayouts/layout_${op}`,
    coll: () => 'seatLayouts',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'buses',
    doc: (op) => `buses/bus_${op}`,
    coll: () => 'buses',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'routes',
    doc: (op) => `routes/route_${op}`,
    coll: () => 'routes',
    filters: byOperator,
    readers: OFFICE_PAYMENT,
    platform: true,
  },
  {
    name: 'trips (non-public)',
    doc: (op) => `trips/${TRIP_DRAFT(op)}`,
    coll: () => 'trips',
    filters: byOperator,
    readers: ALL,
    platform: true,
  },
  {
    name: 'trips/seats (non-public trip)',
    doc: (op) => `trips/${TRIP_DRAFT(op)}/seats/1A`,
    coll: (op) => `trips/${TRIP_DRAFT(op)}/seats`,
    readers: ALL,
    platform: true,
  },
  {
    name: 'trips/tripEvents',
    doc: (op) => `trips/${TRIP_PUBLIC(op)}/tripEvents/ev1`,
    coll: (op) => `trips/${TRIP_PUBLIC(op)}/tripEvents`,
    readers: ALL,
    platform: true,
  },
  // DRIVER and CONDUCTOR of op are assigned to the public trip (crewUids).
  {
    name: 'trips/boardingEvents',
    doc: (op) => `trips/${TRIP_PUBLIC(op)}/boardingEvents/be1`,
    coll: (op) => `trips/${TRIP_PUBLIC(op)}/boardingEvents`,
    readers: [...MGMT, 'DRIVER', 'CONDUCTOR'],
    platform: true,
  },
  {
    name: 'scheduleLocks',
    doc: (op) => `scheduleLocks/BUS__bus_${op}`,
    coll: () => 'scheduleLocks',
    filters: byOperator,
    readers: [],
    platform: false,
  },
  {
    name: 'seatHolds',
    doc: (op) => `seatHolds/hold_${op}`,
    coll: () => 'seatHolds',
    filters: byOperator,
    readers: OFFICE_BOOKING,
    platform: true,
  },
  {
    name: 'bookings',
    doc: (op) => `bookings/bk_${op}`,
    coll: () => 'bookings',
    filters: byOperator,
    readers: OFFICE_BOOKING,
    platform: true,
  },
  {
    name: 'tickets',
    doc: (op) => `tickets/tk_${op}`,
    coll: () => 'tickets',
    filters: byOperator,
    readers: OFFICE_BOOKING,
    platform: true,
  },
  {
    name: 'payments',
    doc: (op) => `payments/pay_${op}`,
    coll: () => 'payments',
    filters: byOperator,
    readers: OFFICE_PAYMENT,
    platform: true,
  },
  {
    name: 'payments/attempts',
    doc: (op) => `payments/pay_${op}/attempts/att1`,
    coll: (op) => `payments/pay_${op}/attempts`,
    readers: ADMIN,
    platform: true,
  },
  {
    name: 'refunds',
    doc: (op) => `refunds/rf_${op}`,
    coll: () => 'refunds',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'cashierShifts',
    doc: (op) => `cashierShifts/shift_${op}`,
    coll: () => 'cashierShifts',
    // The ticket agent owns the seeded shift; agents must filter by their own uid.
    filters: (op, role) =>
      role === 'TICKET_AGENT'
        ? [
            ['operatorId', op],
            ['agentUid', staffUid('TICKET_AGENT', op)],
          ]
        : byOperator(op),
    readers: [...MGMT, 'TICKET_AGENT'],
    platform: true,
  },
  {
    name: 'commissionRules',
    doc: (op) => `commissionRules/cr_${op}`,
    coll: () => 'commissionRules',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'ledgerEntries',
    doc: (op) => `ledgerEntries/le_${op}`,
    coll: () => 'ledgerEntries',
    filters: byOperator,
    readers: ADMIN,
    platform: true,
  },
  {
    name: 'settlementStatements',
    doc: (op) => `settlementStatements/st_${op}`,
    coll: () => 'settlementStatements',
    filters: byOperator,
    readers: ADMIN,
    platform: true,
  },
  {
    name: 'dailyStats',
    doc: (op) => `dailyStats/${op}__2026-12-04`,
    coll: () => 'dailyStats',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'devices',
    doc: (op) => `devices/dev_${op}`,
    coll: () => 'devices',
    filters: byOperator,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'tripLocations (non-public)',
    doc: (op) => `tripLocations/${TRIP_DRAFT(op)}`,
    coll: () => 'tripLocations',
    filters: byOperator,
    readers: ALL,
    platform: true,
  },
  {
    name: 'tripLocations/history',
    doc: (op) => `tripLocations/${TRIP_PUBLIC(op)}/history/dev_${op}_1`,
    coll: (op) => `tripLocations/${TRIP_PUBLIC(op)}/history`,
    readers: MGMT,
    platform: true,
  },
  {
    name: 'parcels',
    doc: (op) => `parcels/pc_${op}`,
    coll: () => 'parcels',
    filters: byOperator,
    readers: PARCEL,
    platform: true,
  },
  {
    name: 'parcels/parcelEvents',
    doc: (op) => `parcels/pc_${op}/parcelEvents/pe1`,
    coll: (op) => `parcels/pc_${op}/parcelEvents`,
    readers: PARCEL,
    platform: true,
  },
  {
    name: 'parcelCollections',
    doc: (op) => `parcelCollections/pc_${op}`,
    coll: () => 'parcelCollections',
    filters: byOperator,
    readers: PARCEL,
    platform: true,
  },
  {
    name: 'parcelOtps',
    doc: (op) => `parcelOtps/pc_${op}`,
    coll: () => 'parcelOtps',
    filters: byOperator,
    readers: [],
    platform: false,
  },
  {
    name: 'notifications (staff)',
    doc: (op) => `notifications/n_${op}`,
    coll: () => 'notifications',
    filters: byOperator,
    readers: [],
    platform: true,
  },
  {
    name: 'auditLogs',
    doc: (op) => `auditLogs/audit_${op}`,
    coll: () => 'auditLogs',
    filters: byOperator,
    readers: [],
    platform: false,
  },
  {
    name: 'outboxEvents',
    doc: (op) => `outboxEvents/ob_${op}`,
    coll: () => 'outboxEvents',
    filters: byOperator,
    readers: [],
    platform: false,
  },
  {
    name: 'uniqueKeys',
    doc: (op) => `uniqueKeys/busReg__global__ABC${op.toUpperCase()}`,
    coll: () => 'uniqueKeys',
    filters: byOperator,
    readers: [],
    platform: false,
  },
];

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createEnv();
  await seed(env);
});

afterAll(async () => {
  await env.cleanup();
});

describe.each(CASES)('$name', (c) => {
  const filtersFor = (op: string, role: OperatorRole): Filter[] => c.filters?.(op, role) ?? [];

  for (const role of ALL) {
    const isReader = c.readers.includes(role);

    it(`${role} of the owning operator ${isReader ? 'CAN' : 'cannot'} get`, async () => {
      const p = staffOf(OP_A, role);
      const op = getDoc(ctxAs(env, p), c.doc(OP_A));
      await (isReader ? assertSucceeds(op) : assertFails(op));
    });

    it(`${role} of another operator cannot get (cross-tenant)`, async () => {
      await assertFails(getDoc(ctxAs(env, staffOf(OP_B, role)), c.doc(OP_A)));
    });

    it(`${role} of another operator cannot list the victim tenant`, async () => {
      await assertFails(
        listDocs(ctxAs(env, staffOf(OP_B, role)), c.coll(OP_A), filtersFor(OP_A, role)),
      );
    });

    if (isReader) {
      it(`${role} can list own tenant with the required filters`, async () => {
        await assertSucceeds(
          listDocs(ctxAs(env, staffOf(OP_A, role)), c.coll(OP_A), filtersFor(OP_A, role)),
        );
      });

      if (c.filters) {
        it(`${role} cannot list without the operatorId filter`, async () => {
          await assertFails(listDocs(ctxAs(env, staffOf(OP_A, role)), c.coll(OP_A)));
        });
      }
    }
  }

  for (const p of [personas.superAdmin, personas.support]) {
    it(`${p.claims?.role} ${c.platform ? 'CAN' : 'cannot'} get and list`, async () => {
      // Await each request as it is made: starting both first leaves the second
      // rejection unobserved while the first is awaited (unhandled rejection).
      const assert = c.platform ? assertSucceeds : assertFails;
      await assert(getDoc(ctxAs(env, p), c.doc(OP_A)));
      await assert(listDocs(ctxAs(env, p), c.coll(OP_A)));
    });
  }

  it('a non-owning customer cannot get or list', async () => {
    // customer2 owns only opB's owner-linked docs.
    await assertFails(getDoc(ctxAs(env, personas.customer2), c.doc(OP_A)));
    await assertFails(
      listDocs(ctxAs(env, personas.customer2), c.coll(OP_A), filtersFor(OP_A, 'OPERATOR_ADMIN')),
    );
  });

  it('an anonymous user cannot get or list', async () => {
    await assertFails(getDoc(anon(env), c.doc(OP_A)));
    await assertFails(listDocs(anon(env), c.coll(OP_A), filtersFor(OP_A, 'OPERATOR_ADMIN')));
  });
});

describe('operators/{operatorId}', () => {
  for (const role of ALL) {
    it(`${role} can get own operator doc but not another operator's`, async () => {
      await assertSucceeds(getDoc(ctxAs(env, staffOf(OP_A, role)), `operators/${OP_A}`));
      await assertFails(getDoc(ctxAs(env, staffOf(OP_A, role)), `operators/${OP_B}`));
    });
    it(`${role} cannot list operators`, async () => {
      await assertFails(listDocs(ctxAs(env, staffOf(OP_A, role)), 'operators'));
      await assertFails(listDocs(ctxAs(env, staffOf(OP_A, role)), 'operators', [['id', OP_A]]));
    });
  }
  it('platform can list operators', async () => {
    await assertSucceeds(listDocs(ctxAs(env, personas.superAdmin), 'operators'));
    await assertSucceeds(listDocs(ctxAs(env, personas.support), 'operators'));
  });
  it('operators are not public', async () => {
    await assertFails(getDoc(anon(env), `operators/${OP_A}`));
    await assertFails(getDoc(ctxAs(env, personas.customer1), `operators/${OP_A}`));
  });
});

describe('boarding events: crew must be assigned to the trip', () => {
  it('an unassigned conductor of the same operator cannot read boarding events', async () => {
    const ctx = ctxAs(env, personas.conductorA2);
    await assertFails(getDoc(ctx, `trips/${TRIP_PUBLIC(OP_A)}/boardingEvents/be1`));
    await assertFails(listDocs(ctx, `trips/${TRIP_PUBLIC(OP_A)}/boardingEvents`));
  });
  it('the unassigned conductor can still read the trip itself', async () => {
    await assertSucceeds(getDoc(ctxAs(env, personas.conductorA2), `trips/${TRIP_DRAFT(OP_A)}`));
  });
});

describe('crew trip query', () => {
  it('crew list their trips with operatorId + crewUids filters', async () => {
    const driver = staffOf(OP_A, 'DRIVER');
    const ctx = ctxAs(env, driver);
    const q = ctx
      .firestore()
      .collection('trips')
      .where('operatorId', '==', OP_A)
      .where('crewUids', 'array-contains', driver.uid);
    await assertSucceeds(q.get());
  });
  it('crew query without operatorId is rejected', async () => {
    const driver = staffOf(OP_A, 'DRIVER');
    const q = ctxAs(env, driver)
      .firestore()
      .collection('trips')
      .where('crewUids', 'array-contains', driver.uid);
    await assertFails(q.get());
  });
});

describe('collection-group queries are not allowed from clients', () => {
  it('managers cannot run a boardingEvents collection-group query', async () => {
    const q = ctxAs(env, staffOf(OP_A, 'OPERATOR_MANAGER'))
      .firestore()
      .collectionGroup('boardingEvents')
      .where('operatorId', '==', OP_A);
    await assertFails(q.get());
  });
  it('platform cannot run a seats collection-group query', async () => {
    const q = ctxAs(env, personas.superAdmin).firestore().collectionGroup('seats');
    await assertFails(q.get());
  });
});
