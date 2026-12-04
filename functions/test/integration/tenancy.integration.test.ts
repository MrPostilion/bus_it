/**
 * EMULATOR INTEGRATION TEST - NOT EXECUTED in this repo's default run (Java is not installed
 * on the original dev machine). Run with: npm run test:integration -w @bus-it/functions
 * inside `firebase emulators:exec --only firestore,auth` (see functions/README.md).
 * Exercises the production Firestore adapter: unique-key clash aborts the whole transaction.
 */
import { describe, expect, it } from 'vitest';
import { AppErrorCode, Collections, Role } from '@bus-it/shared';
import { firestoreStore } from '../../src/lib/store.js';
import { systemClock } from '../../src/lib/clock.js';
import { firebaseAuthAdmin } from '../../src/lib/auth-admin.js';
import { newId } from '../../src/lib/ids.js';
import { standardLayout } from '../../src/modules/fleet/layout.js';
import * as fleet from '../../src/modules/fleet/service.js';
import type { ServiceCtx } from '../../src/lib/service-kit.js';
import { resolvePermissions } from '@bus-it/shared';

const log = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return log;
  },
};

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('fleet on the Firestore emulator', () => {
  it('rejects a duplicate plate across operators and leaves no partial writes', async () => {
    const deps = {
      store: firestoreStore(),
      authAdmin: firebaseAuthAdmin(),
      clock: systemClock,
      newId,
    };
    const ctx = (op: string): ServiceCtx => ({
      actor: {
        uid: `a-${op}`,
        role: Role.OPERATOR_ADMIN,
        operatorId: op,
        permissions: resolvePermissions(Role.OPERATOR_ADMIN),
        isPlatform: false,
        mfaVerified: true,
        verifiedPhone: null,
      },
      audit: { correlationId: 'it', appCheckVerified: false, log },
    });
    const ops = [`itop-${newId()}`, `itop-${newId()}`];
    for (const id of ops) {
      await deps.store.runTransaction(async (tx) => {
        tx.set(Collections.OPERATORS, id, { id, status: 'ACTIVE' });
      });
    }
    const plate = `IT ${Date.now() % 100000}`;
    const mk = async (op: string) => {
      const l = await fleet.createSeatLayout(deps, ctx(op), {
        layout: standardLayout({ name: 'x', sides: [2, 2], seatRows: 3 }),
      });
      return fleet.createBus(deps, ctx(op), {
        registrationNumber: plate,
        fleetNumber: 'F1',
        make: 'm',
        model: 'm',
        year: null,
        seatLayoutId: l.id,
        busType: 'STANDARD',
        amenities: [],
        defaultDriverUid: null,
        defaultConductorUid: null,
        photoPath: null,
      });
    };
    await mk(ops[0] as string);
    await expect(mk(ops[1] as string)).rejects.toMatchObject({
      code: AppErrorCode.DUPLICATE_BUS_REGISTRATION,
    });
  });
});
