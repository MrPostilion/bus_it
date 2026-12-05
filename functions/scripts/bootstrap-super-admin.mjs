// Creates the FIRST PLATFORM_SUPER_ADMIN with the Admin SDK (docs/adr/0005).
// Not an endpoint: run by a project owner with Application Default Credentials.
//
//   node scripts/bootstrap-super-admin.mjs --project busit-zm-dev --email you@example.com --name "Your Name"
//
// Refuses to run if an ACTIVE super admin already exists (use auth-createPlatformUser instead).
// Against the emulators set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST.
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const out = (m) => process.stdout.write(`${m}\n`);

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--'))
      args[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return args;
}

export function validate(args) {
  const errors = [];
  if (!args.project || typeof args.project !== 'string') errors.push('--project is required');
  if (!args.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(args.email)))
    errors.push('--email must be a valid email');
  if (!args.name || typeof args.name !== 'string' || args.name.trim().length < 2)
    errors.push('--name is required');
  return errors;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const errors = validate(args);
  if (errors.length) {
    process.stderr.write(
      `${errors.join('\n')}\nUsage: node scripts/bootstrap-super-admin.mjs --project <id> --email <email> --name "<name>"\n`,
    );
    process.exit(2);
  }
  const email = String(args.email).toLowerCase();
  initializeApp({ projectId: args.project });
  const db = getFirestore();
  const auth = getAuth();

  const existing = await db
    .collection('users')
    .where('role', '==', 'PLATFORM_SUPER_ADMIN')
    .where('status', '==', 'ACTIVE')
    .limit(1)
    .get();
  if (!existing.empty) {
    process.stderr.write(
      'An active PLATFORM_SUPER_ADMIN already exists. Use the auth-createPlatformUser callable.\n',
    );
    process.exit(1);
  }

  let user;
  try {
    user = await auth.getUserByEmail(email);
    if (user.customClaims?.role) {
      process.stderr.write(`That account already has role ${user.customClaims.role}; refusing.\n`);
      process.exit(1);
    }
  } catch (e) {
    if (e?.code !== 'auth/user-not-found') throw e;
    user = await auth.createUser({ email, displayName: args.name, emailVerified: false });
  }

  const now = Timestamp.now();
  const ref = db.collection('users').doc(user.uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cv = (snap.exists ? (snap.data().claimsVersion ?? 0) : 0) + 1;
    tx.set(ref, {
      uid: user.uid,
      role: 'PLATFORM_SUPER_ADMIN',
      operatorId: null,
      status: 'ACTIVE',
      displayName: args.name,
      phoneE164: snap.exists ? (snap.data().phoneE164 ?? null) : null,
      email,
      claimsVersion: cv,
      permissionGrants: [],
      permissionRevokes: [],
      mfaEnrolled: false,
      lastSeenAt: null,
      schemaVersion: 1,
      createdAt: snap.exists ? snap.data().createdAt : now,
      createdBy: 'system:bootstrap',
      updatedAt: now,
      updatedBy: 'system:bootstrap',
    });
    const auditId = randomUUID();
    tx.create(db.collection('auditLogs').doc(auditId), {
      id: auditId,
      at: now,
      actorUid: 'system:bootstrap',
      actorRole: 'SYSTEM',
      actorOperatorId: null,
      operatorId: null,
      crossTenant: false,
      action: 'auth.bootstrapSuperAdmin',
      resourceType: 'user',
      resourceId: user.uid,
      before: null,
      after: { role: 'PLATFORM_SUPER_ADMIN', status: 'ACTIVE' },
      reason: 'first super admin bootstrap',
      correlationId: `bootstrap-${auditId}`,
      appCheckVerified: false,
    });
    await auth.setCustomUserClaims(user.uid, { role: 'PLATFORM_SUPER_ADMIN', cv });
  });
  await auth.revokeRefreshTokens(user.uid);
  const link = await auth.generatePasswordResetLink(email).catch(() => null);
  out(`Created PLATFORM_SUPER_ADMIN ${user.uid} (${email}).`);
  out('Enrol a TOTP second factor at first sign-in (required for this role).');
  if (link) out(`Password setup link (single use, treat as a secret): ${link}`);
}

const isMain =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  main().catch((e) => {
    process.stderr.write(`Bootstrap failed: ${e?.message ?? e}\n`);
    process.exit(1);
  });
}
