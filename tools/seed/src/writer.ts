/**
 * Writes the plan to the Firebase EMULATORS. Only imported by the CLI after the safety guard
 * passed. `set()` overwrites by deterministic id, so reruns are idempotent.
 */
import { getApps, initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GeoPoint, Timestamp, getFirestore } from 'firebase-admin/firestore';
import type { EmulatorTarget } from './safety.js';
import { GeoPt, Ts, type PlannedDoc, type SeedContext } from './support.js';

function toFirestore(value: unknown): unknown {
  if (value instanceof Ts) return Timestamp.fromMillis(value.ms);
  if (value instanceof GeoPt) return new GeoPoint(value.latitude, value.longitude);
  if (Array.isArray(value)) return value.map(toFirestore);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toFirestore(v)]));
  }
  return value;
}

export interface WriteResult {
  docs: number;
  authCreated: number;
  authUpdated: number;
}

export async function writePlan(
  plan: SeedContext,
  target: EmulatorTarget,
  opts: { auth: boolean },
): Promise<WriteResult> {
  // Defence in depth: the env must still point at the emulator when the SDK initialises.
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST vanished');
  const app = getApps()[0] ?? initializeApp({ projectId: target.projectId });
  const db = getFirestore(app);
  const result: WriteResult = { docs: 0, authCreated: 0, authUpdated: 0 };

  const writer = db.bulkWriter();
  writer.onWriteError((e) => e.failedAttempts < 3);
  const docs: PlannedDoc[] = [...plan.docs.values()];
  for (const d of docs) {
    void writer.set(db.doc(d.path), toFirestore(d.data) as Record<string, unknown>);
    result.docs++;
  }
  await writer.close();

  if (opts.auth) {
    if (!process.env.FIREBASE_AUTH_EMULATOR_HOST)
      throw new Error('FIREBASE_AUTH_EMULATOR_HOST vanished');
    const auth = getAuth(app);
    for (const u of plan.authUsers) {
      const props = {
        displayName: u.displayName,
        ...(u.email ? { email: u.email, emailVerified: true } : {}),
        ...(u.phoneNumber ? { phoneNumber: u.phoneNumber } : {}),
        ...(u.password ? { password: u.password } : {}),
        disabled: false,
      };
      try {
        await auth.getUser(u.uid);
        await auth.updateUser(u.uid, props);
        result.authUpdated++;
      } catch (e) {
        if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
        await auth.createUser({ uid: u.uid, ...props });
        result.authCreated++;
      }
      // ADR 0005: claims are { role, operatorId?, cv }; the key is omitted for platform users.
      await auth.setCustomUserClaims(
        u.uid,
        u.claims
          ? {
              role: u.claims.role,
              ...(u.claims.operatorId ? { operatorId: u.claims.operatorId } : {}),
              cv: u.claims.cv,
            }
          : null,
      );
    }
  }
  await deleteApp(app);
  return result;
}
