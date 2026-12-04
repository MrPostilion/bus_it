/**
 * Public reads, customer ownership, session/claims edge cases (no claims, stale claims,
 * deactivated users, missing users doc, missing MFA) and operator status (suspended,
 * deactivated, pending).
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
  OP_DEACTIVATED,
  OP_PENDING,
  OP_SUSPENDED,
  personas,
  seed,
  staffOf,
  TRIP_DRAFT,
  TRIP_PUBLIC,
  type Persona,
} from '../src/fixtures.js';
import { getDoc, listDocs } from '../src/helpers.js';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createEnv();
  await seed(env);
});

afterAll(async () => {
  await env.cleanup();
});

// ====================================================================== public reads

describe('public reads (anonymous and any signed-in user)', () => {
  const readers = (): { label: string; ctx: () => ReturnType<typeof anon> }[] => [
    { label: 'anonymous', ctx: () => anon(env) },
    { label: 'customer', ctx: () => ctxAs(env, personas.customer2) },
    { label: 'staff of another operator', ctx: () => ctxAs(env, staffOf('opB', 'TICKET_AGENT')) },
  ];

  for (const r of readers()) {
    describe(r.label, () => {
      it('can read cities and stations (get + list)', async () => {
        await assertSucceeds(getDoc(r.ctx(), 'cities/lusaka'));
        await assertSucceeds(listDocs(r.ctx(), 'cities'));
        await assertSucceeds(getDoc(r.ctx(), 'stations/st_intercity'));
        await assertSucceeds(listDocs(r.ctx(), 'stations'));
      });
      it('can read config/platformSettings but no other config doc', async () => {
        await assertSucceeds(getDoc(r.ctx(), 'config/platformSettings'));
        await assertFails(getDoc(r.ctx(), 'config/secretStuff'));
        await assertFails(listDocs(r.ctx(), 'config'));
      });
      it('can get a public trip, its seats and its latest location', async () => {
        await assertSucceeds(getDoc(r.ctx(), `trips/${TRIP_PUBLIC(OP_A)}`));
        await assertSucceeds(getDoc(r.ctx(), `trips/${TRIP_PUBLIC(OP_A)}/seats/1A`));
        await assertSucceeds(listDocs(r.ctx(), `trips/${TRIP_PUBLIC(OP_A)}/seats`));
        await assertSucceeds(getDoc(r.ctx(), `tripLocations/${TRIP_PUBLIC(OP_A)}`));
      });
      it('can list trips only with isPublic == true', async () => {
        await assertSucceeds(listDocs(r.ctx(), 'trips', [['isPublic', true]]));
        await assertFails(listDocs(r.ctx(), 'trips'));
      });
      it('cannot read a non-public trip, its seats or its location', async () => {
        await assertFails(getDoc(r.ctx(), `trips/${TRIP_DRAFT(OP_A)}`));
        await assertFails(getDoc(r.ctx(), `trips/${TRIP_DRAFT(OP_A)}/seats/1A`));
        await assertFails(listDocs(r.ctx(), `trips/${TRIP_DRAFT(OP_A)}/seats`));
        await assertFails(getDoc(r.ctx(), `tripLocations/${TRIP_DRAFT(OP_A)}`));
      });
      it('cannot read trip events, boarding events or location history of a public trip', async () => {
        await assertFails(listDocs(r.ctx(), `trips/${TRIP_PUBLIC(OP_A)}/events`));
        await assertFails(listDocs(r.ctx(), `trips/${TRIP_PUBLIC(OP_A)}/boardingEvents`));
        await assertFails(listDocs(r.ctx(), `tripLocations/${TRIP_PUBLIC(OP_A)}/history`));
      });
      it('cannot read config/qrPublicKeys unless staff', async () => {
        const op = getDoc(r.ctx(), 'config/qrPublicKeys');
        await (r.label === 'staff of another operator' ? assertSucceeds(op) : assertFails(op));
      });
    });
  }

  it('public trips of a SUSPENDED operator stay readable (existing tickets remain valid)', async () => {
    await assertSucceeds(getDoc(anon(env), `trips/${TRIP_PUBLIC(OP_SUSPENDED)}`));
    await assertSucceeds(listDocs(anon(env), `trips/${TRIP_PUBLIC(OP_SUSPENDED)}/seats`));
    await assertSucceeds(getDoc(anon(env), `tripLocations/${TRIP_PUBLIC(OP_SUSPENDED)}`));
  });

  it('platform roles can read config/qrPublicKeys', async () => {
    await assertSucceeds(getDoc(ctxAs(env, personas.superAdmin), 'config/qrPublicKeys'));
    await assertSucceeds(getDoc(ctxAs(env, personas.support), 'config/qrPublicKeys'));
  });
});

// ====================================================================== customers

describe('customer ownership', () => {
  const c1 = (): ReturnType<typeof anon> => ctxAs(env, personas.customer1);
  const c2 = (): ReturnType<typeof anon> => ctxAs(env, personas.customer2);

  it('reads own users doc only', async () => {
    await assertSucceeds(getDoc(c1(), `users/${personas.customer1.uid}`));
    await assertFails(getDoc(c1(), `users/${personas.customer2.uid}`));
    await assertFails(listDocs(c1(), 'users'));
    await assertFails(listDocs(c1(), 'users', [['uid', personas.customer1.uid]]));
  });

  it('reads own booking and ticket', async () => {
    await assertSucceeds(getDoc(c1(), `bookings/bk_${OP_A}`));
    await assertSucceeds(getDoc(c1(), `tickets/tk_${OP_A}`));
  });

  it("cannot read another customer's ticket or booking", async () => {
    await assertFails(getDoc(c2(), `tickets/tk_${OP_A}`));
    await assertFails(getDoc(c2(), `bookings/bk_${OP_A}`));
  });

  it("cannot query for another customer's tickets", async () => {
    await assertFails(listDocs(c2(), 'tickets', [['customerUid', personas.customer1.uid]]));
    await assertFails(listDocs(c2(), 'bookings', [['customerUid', personas.customer1.uid]]));
  });

  it('cannot read counter-sale tickets/bookings (customerUid null)', async () => {
    await assertFails(getDoc(c1(), `tickets/tkCounter_${OP_A}`));
    await assertFails(getDoc(c1(), `bookings/bkCounter_${OP_A}`));
  });

  it('lists own tickets/bookings/holds/payments/notifications with the owner filter', async () => {
    const uid = personas.customer1.uid;
    await assertSucceeds(listDocs(c1(), 'tickets', [['customerUid', uid]]));
    await assertSucceeds(listDocs(c1(), 'bookings', [['customerUid', uid]]));
    await assertSucceeds(listDocs(c1(), 'seatHolds', [['holderUid', uid]]));
    await assertSucceeds(listDocs(c1(), 'payments', [['initiatedByUid', uid]]));
    await assertSucceeds(listDocs(c1(), 'notifications', [['recipientUid', uid]]));
  });

  it('cannot list without the owner filter', async () => {
    for (const coll of ['tickets', 'bookings', 'seatHolds', 'payments', 'notifications']) {
      await assertFails(listDocs(c1(), coll));
    }
  });

  it('ordered ticket query used by the PWA is allowed', async () => {
    const q = c1()
      .firestore()
      .collection('tickets')
      .where('customerUid', '==', personas.customer1.uid)
      .orderBy('departureAt', 'desc');
    await assertSucceeds(q.get());
  });

  it('owner-read of holds, payments and notifications; denied for other customers', async () => {
    await assertSucceeds(getDoc(c1(), `seatHolds/hold_${OP_A}`));
    await assertSucceeds(getDoc(c1(), `payments/pay_${OP_A}`));
    await assertSucceeds(getDoc(c1(), `notifications/n_${OP_A}`));
    await assertFails(getDoc(c2(), `seatHolds/hold_${OP_A}`));
    await assertFails(getDoc(c2(), `payments/pay_${OP_A}`));
    await assertFails(getDoc(c2(), `notifications/n_${OP_A}`));
  });

  it('cannot read payment attempts of own payment, parcels, or server-only docs', async () => {
    await assertFails(listDocs(c1(), `payments/pay_${OP_A}/attempts`));
    await assertFails(getDoc(c1(), `parcels/pc_${OP_A}`));
    await assertFails(getDoc(c1(), 'idempotencyKeys/abc'));
    await assertFails(getDoc(c1(), 'pushTokens/tokhash'));
  });

  it('a customer cannot read staff-only tenant data', async () => {
    for (const path of [
      `trips/${TRIP_DRAFT(OP_A)}`,
      `buses/bus_${OP_A}`,
      `routes/route_${OP_A}`,
      `operatorEmployees/driver_${OP_A}`,
    ]) {
      await assertFails(getDoc(c1(), path));
    }
  });
});

// ====================================================================== session / claims

describe('sessions and claims', () => {
  const tripPath = `trips/${TRIP_DRAFT(OP_A)}`;
  const bookingPath = `bookings/bk_${OP_A}`;

  const deniedPersonas: [string, Persona][] = [
    ['staff claims but no users doc', personas.noUserDocAdminA],
    ['stale claims version (cv 1 vs users.claimsVersion 2)', personas.staleManagerA],
    ['deactivated user with a still-valid token', personas.deactivatedAgentA],
    ['token operator differs from users doc (moved tenant)', personas.movedAgentA],
    ['operator role without operatorId', personas.agentNoOperator],
    ['platform role carrying an operatorId', personas.platformWithOperator],
    ['unknown role claim', personas.unknownRole],
  ];

  for (const [label, p] of deniedPersonas) {
    it(`denies tenant reads: ${label}`, async () => {
      await assertFails(getDoc(ctxAs(env, p), tripPath));
      await assertFails(getDoc(ctxAs(env, p), bookingPath));
      await assertFails(listDocs(ctxAs(env, p), 'bookings', [['operatorId', OP_A]]));
      await assertFails(getDoc(ctxAs(env, p), 'config/qrPublicKeys'));
    });
  }

  it('a user with no custom claims is a customer: own users doc + public data only', async () => {
    const ctx = ctxAs(env, personas.customer2);
    await assertSucceeds(getDoc(ctx, `users/${personas.customer2.uid}`));
    await assertSucceeds(getDoc(ctx, `trips/${TRIP_PUBLIC(OP_A)}`));
    await assertFails(getDoc(ctx, tripPath));
    await assertFails(listDocs(ctx, 'bookings', [['operatorId', OP_A]]));
  });

  it('a signed-in user with no claims and no users doc reads only public data', async () => {
    const ctx = env.authenticatedContext('brand_new_user', { phone_number: '+260971000099' });
    await assertFails(getDoc(ctx, `users/${personas.customer1.uid}`));
    await assertSucceeds(getDoc(ctx, 'cities/lusaka'));
    await assertFails(getDoc(ctx, tripPath));
  });

  describe('MFA for privileged roles', () => {
    const privileged: Persona[] = [
      staffOf(OP_A, 'OPERATOR_ADMIN'),
      staffOf(OP_A, 'OPERATOR_MANAGER'),
      personas.superAdmin,
      personas.support,
    ];
    for (const p of privileged) {
      it(`${p.claims?.role} without a second factor is denied`, async () => {
        await assertFails(getDoc(ctxAs(env, p, { mfa: false }), tripPath));
        await assertFails(getDoc(ctxAs(env, p, { mfa: false }), bookingPath));
      });
      it(`${p.claims?.role} with a second factor is allowed`, async () => {
        await assertSucceeds(getDoc(ctxAs(env, p, { mfa: true }), tripPath));
      });
    }
    for (const role of ['TICKET_AGENT', 'PARCEL_AGENT', 'DRIVER', 'CONDUCTOR'] as const) {
      it(`${role} does not need a second factor`, async () => {
        await assertSucceeds(getDoc(ctxAs(env, staffOf(OP_A, role), { mfa: false }), tripPath));
      });
    }
  });
});

// ====================================================================== operator status

describe('operator status', () => {
  it('SUSPENDED operator: staff keep read access to their tenant (to run sold trips, reconcile)', async () => {
    const admin = ctxAs(env, staffOf(OP_SUSPENDED, 'OPERATOR_ADMIN'));
    await assertSucceeds(getDoc(admin, `trips/${TRIP_DRAFT(OP_SUSPENDED)}`));
    await assertSucceeds(listDocs(admin, 'bookings', [['operatorId', OP_SUSPENDED]]));
    await assertSucceeds(getDoc(admin, `operators/${OP_SUSPENDED}`));
    const driver = ctxAs(env, staffOf(OP_SUSPENDED, 'DRIVER'));
    await assertSucceeds(getDoc(driver, `trips/${TRIP_DRAFT(OP_SUSPENDED)}`));
  });

  it('SUSPENDED operator staff still cannot read other tenants', async () => {
    const admin = ctxAs(env, staffOf(OP_SUSPENDED, 'OPERATOR_ADMIN'));
    await assertFails(getDoc(admin, `trips/${TRIP_DRAFT(OP_A)}`));
    await assertFails(getDoc(admin, `bookings/bk_${OP_A}`));
  });

  for (const op of [OP_DEACTIVATED, OP_PENDING]) {
    it(`${op} operator: staff cannot read tenant data`, async () => {
      for (const role of ['OPERATOR_ADMIN', 'TICKET_AGENT', 'DRIVER'] as const) {
        const ctx = ctxAs(env, staffOf(op, role));
        await assertFails(getDoc(ctx, `trips/${TRIP_DRAFT(op)}`));
        await assertFails(listDocs(ctx, 'tickets', [['operatorId', op]]));
        await assertFails(getDoc(ctx, 'config/qrPublicKeys'));
      }
    });
    it(`${op} operator: staff can still read their own operator doc (to see the status)`, async () => {
      await assertSucceeds(getDoc(ctxAs(env, staffOf(op, 'OPERATOR_ADMIN')), `operators/${op}`));
    });
  }

  it('platform reads tenant data of any status', async () => {
    const ctx = ctxAs(env, personas.superAdmin);
    for (const op of [OP_SUSPENDED, OP_DEACTIVATED, OP_PENDING]) {
      await assertSucceeds(getDoc(ctx, `trips/${TRIP_DRAFT(op)}`));
    }
  });
});

// ====================================================================== platform-only & server-only

describe('platform-only and server-only collections', () => {
  it('paymentWebhooks and supportCases: platform only', async () => {
    for (const path of ['paymentWebhooks/MOCK__evt1', 'supportCases/case1']) {
      await assertSucceeds(getDoc(ctxAs(env, personas.superAdmin), path));
      await assertSucceeds(getDoc(ctxAs(env, personas.support), path));
      await assertFails(getDoc(ctxAs(env, staffOf(OP_A, 'OPERATOR_ADMIN')), path));
      await assertFails(getDoc(ctxAs(env, personas.customer1), path));
    }
  });

  it('PLATFORM dailyStats doc: platform only', async () => {
    await assertSucceeds(
      getDoc(ctxAs(env, personas.superAdmin), 'dailyStats/PLATFORM__2026-12-04'),
    );
    await assertFails(
      getDoc(ctxAs(env, staffOf(OP_A, 'OPERATOR_ADMIN')), 'dailyStats/PLATFORM__2026-12-04'),
    );
  });

  const serverOnly = [
    'idempotencyKeys/abc',
    'rateLimits/trackParcel__ip__h',
    'pushTokens/tokhash',
    'config/secretStuff',
    `auditLogs/audit_${OP_A}`,
    `outboxEvents/ob_${OP_A}`,
    `parcelOtps/pc_${OP_A}`,
    `scheduleLocks/BUS__bus_${OP_A}`,
    `uniqueKeys/busReg__global__ABCOPA`,
  ];
  for (const path of serverOnly) {
    it(`${path} is unreadable by everyone, including platform`, async () => {
      for (const p of [
        personas.superAdmin,
        personas.support,
        staffOf(OP_A, 'OPERATOR_ADMIN'),
        personas.customer1,
      ]) {
        await assertFails(getDoc(ctxAs(env, p), path));
      }
      await assertFails(getDoc(anon(env), path));
      await assertFails(listDocs(ctxAs(env, personas.superAdmin), path.split('/')[0] ?? path));
    });
  }
});
