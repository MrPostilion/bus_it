/**
 * Operators service: application/onboarding, approval, suspension/reactivation, profile
 * updates. Employee management lives in employees.ts. Pure of Firebase: all I/O goes
 * through the injected Store / AuthAdmin / Clock (unit-tested with in-memory fakes).
 */
import {
  AppErrorCode,
  assertTransition,
  Collections,
  OPERATOR_TRANSITIONS,
  OperatorStatus,
  Role,
  UniqueKeyKind,
  UserStatus,
  type CreateOperatorInput,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type OperatorSettings,
  type SubmitOperatorApplicationInput,
  type UpdateOperatorInput,
  type UserDoc,
} from '@bus-it/shared';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import {
  assertUniquesFree,
  audit,
  createUniques,
  loadOperator,
  nowOf,
  releaseUniques,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import type { Instant } from '../../lib/store.js';
import {
  applyAuthUpdates,
  DEFAULT_OPERATOR_SETTINGS,
  employeeDoc,
  staffUserDoc,
  type ClaimsUpdate,
} from './staff.js';

type OperatorProfileInput = Pick<
  SubmitOperatorApplicationInput,
  | 'name'
  | 'tradingName'
  | 'slug'
  | 'registrationNumber'
  | 'tpin'
  | 'roadServicePermitNumber'
  | 'contactEmail'
  | 'contactPhoneE164'
  | 'physicalAddress'
>;

export const operatorUniques = (
  operatorId: string,
  slug: string,
  registrationNumber: string,
): UniqueSpec[] => [
  {
    kind: UniqueKeyKind.OPERATOR_SLUG,
    scope: 'global',
    value: slug,
    ownerCollection: Collections.OPERATORS,
    ownerId: operatorId,
    operatorId,
    conflict: AppErrorCode.DUPLICATE_CODE,
    label: 'Operator slug',
  },
  {
    kind: UniqueKeyKind.OPERATOR_REGISTRATION_NUMBER,
    scope: 'global',
    value: registrationNumber,
    ownerCollection: Collections.OPERATORS,
    ownerId: operatorId,
    operatorId,
    conflict: AppErrorCode.DUPLICATE_CODE,
    label: 'Registration number',
  },
];

export function buildOperatorDoc(
  id: string,
  p: OperatorProfileInput,
  status: OperatorStatus,
  settings: OperatorSettings,
  actorUid: string,
  now: Instant,
): OperatorDoc {
  return {
    id,
    name: p.name,
    tradingName: p.tradingName ?? null,
    slug: p.slug,
    registrationNumber: p.registrationNumber,
    tpin: p.tpin ?? null,
    roadServicePermitNumber: p.roadServicePermitNumber ?? null,
    contactEmail: p.contactEmail,
    contactPhoneE164: p.contactPhoneE164,
    physicalAddress: p.physicalAddress,
    logoPath: null,
    status,
    statusReason: null,
    approvedAt: status === OperatorStatus.ACTIVE ? now : null,
    approvedBy: status === OperatorStatus.ACTIVE ? actorUid : null,
    activeCommissionRuleId: null,
    settings,
    schemaVersion: 1,
    createdAt: now,
    createdBy: actorUid,
    updatedAt: now,
    updatedBy: actorUid,
  };
}

const operatorSummary = (o: OperatorDoc): Record<string, unknown> => ({
  name: o.name,
  slug: o.slug,
  registrationNumber: o.registrationNumber,
  status: o.status,
});

// ---------------------------------------------------------------- submit application

export interface ApplicantIdentity {
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
}

export async function submitApplication(
  deps: Deps,
  ctx: ServiceCtx,
  input: SubmitOperatorApplicationInput,
  who: ApplicantIdentity,
): Promise<{ id: string; status: 'PENDING_APPROVAL' }> {
  const { actor } = ctx;
  if (actor.role !== Role.CUSTOMER) {
    throw new AppError(AppErrorCode.ALREADY_EXISTS, 'This account already has a staff role');
  }
  if (!who.email || !who.emailVerified) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'A verified email address is required');
  }
  const { idempotencyKey, ...profile } = input;
  const operatorId = deps.newId();

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const existingEmployee = await tx.get<OperatorEmployeeDoc>(
        Collections.OPERATOR_EMPLOYEES,
        actor.uid,
      );
      if (existingEmployee) {
        throw new AppError(AppErrorCode.ALREADY_EXISTS, 'This account already has an application');
      }
      const user = await tx.get<UserDoc>(Collections.USERS, actor.uid);
      const uniques = operatorUniques(operatorId, profile.slug, profile.registrationNumber);
      await assertUniquesFree(tx, uniques);

      const operator = buildOperatorDoc(
        operatorId,
        profile,
        OperatorStatus.PENDING_APPROVAL,
        DEFAULT_OPERATOR_SETTINGS,
        actor.uid,
        now,
      );
      tx.create(Collections.OPERATORS, operatorId, operator as unknown as Record<string, unknown>);
      createUniques(tx, now, uniques);
      // The applicant becomes initial admin on approval; users/{uid} is untouched until then.
      const emp = employeeDoc({
        uid: actor.uid,
        role: Role.OPERATOR_ADMIN,
        operatorId,
        status: UserStatus.INVITED,
        displayName: user?.displayName || who.displayName || profile.contactEmail,
        phoneE164: user?.phoneE164 ?? actor.verifiedPhone,
        email: who.email,
        claimsVersion: 0,
        actorUid: actor.uid,
        now,
        employeeNumber: null,
        homeStationId: null,
      });
      tx.create(
        Collections.OPERATOR_EMPLOYEES,
        actor.uid,
        emp as unknown as Record<string, unknown>,
      );
      audit(tx, ctx, {
        action: 'operators.submitApplication',
        resourceType: 'operator',
        resourceId: operatorId,
        operatorId,
        after: operatorSummary(operator),
      });
      return { id: operatorId, status: OperatorStatus.PENDING_APPROVAL as 'PENDING_APPROVAL' };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'operators-submitApplication',
        key: idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- create operator (platform)

export interface CreateOperatorResult {
  id: string;
  status: OperatorStatus;
  initialAdminUid: string;
  passwordSetupLink: string | null;
}

interface CreatedOperator {
  id: string;
  status: OperatorStatus;
  initialAdminUid: string;
  cv: number;
}

export async function createOperator(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateOperatorInput,
): Promise<CreateOperatorResult> {
  const { actor } = ctx;
  const { idempotencyKey, initialAdmin, settings, activateImmediately, ...profile } = input;
  const status = activateImmediately ? OperatorStatus.ACTIVE : OperatorStatus.PENDING_APPROVAL;

  const idem = {
    uid: actor.uid,
    scope: 'operators-createOperator',
    key: idempotencyKey,
    request: input,
  };
  // A completed earlier run already created the Auth user/claims: skip the pre-checks.
  const replay = await deps.store.findCompleted<CreatedOperator>(idem);
  const committed = replay ?? (await create());

  async function create(): Promise<CreatedOperator> {
    // Auth user first (needs a uid); an orphan with no claims is harmless and reused on retry.
    const existingAuth = await deps.authAdmin.getUserByEmail(initialAdmin.email);
    if (existingAuth?.roleClaim && existingAuth.roleClaim !== Role.CUSTOMER) {
      throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a staff role');
    }
    const adminUid =
      existingAuth?.uid ??
      (
        await deps.authAdmin.createUser({
          email: initialAdmin.email,
          displayName: initialAdmin.displayName,
          ...(initialAdmin.phoneE164 ? { phoneE164: initialAdmin.phoneE164 } : {}),
        })
      ).uid;
    const operatorId = deps.newId();

    return deps.store.runTransaction(
      async (tx) => {
        const now = nowOf(deps);
        const existingUser = await tx.get<UserDoc>(Collections.USERS, adminUid);
        const existingEmployee = await tx.get<OperatorEmployeeDoc>(
          Collections.OPERATOR_EMPLOYEES,
          adminUid,
        );
        if (existingEmployee || (existingUser && existingUser.role !== Role.CUSTOMER)) {
          throw new AppError(AppErrorCode.ALREADY_EXISTS, 'That user already has a staff role');
        }
        const uniques = operatorUniques(operatorId, profile.slug, profile.registrationNumber);
        await assertUniquesFree(tx, uniques);

        const operator = buildOperatorDoc(
          operatorId,
          profile,
          status,
          { ...DEFAULT_OPERATOR_SETTINGS, ...settings },
          actor.uid,
          now,
        );
        const cv = (existingUser?.claimsVersion ?? 0) + (activateImmediately ? 1 : 0);
        const userStatus = activateImmediately ? UserStatus.ACTIVE : UserStatus.INVITED;
        const base = {
          uid: adminUid,
          role: Role.OPERATOR_ADMIN,
          operatorId,
          status: userStatus,
          displayName: initialAdmin.displayName,
          phoneE164: initialAdmin.phoneE164 ?? null,
          email: initialAdmin.email,
          claimsVersion: cv,
          actorUid: actor.uid,
          now,
        };
        tx.create(
          Collections.OPERATORS,
          operatorId,
          operator as unknown as Record<string, unknown>,
        );
        createUniques(tx, now, uniques);
        // While PENDING the admin keeps users.role CUSTOMER-equivalent claims (none set); the
        // staff user doc is written now so approval only flips status and bumps cv.
        tx.set(
          Collections.USERS,
          adminUid,
          staffUserDoc(existingUser, base) as unknown as Record<string, unknown>,
        );
        tx.create(
          Collections.OPERATOR_EMPLOYEES,
          adminUid,
          employeeDoc({ ...base, employeeNumber: null, homeStationId: null }) as unknown as Record<
            string,
            unknown
          >,
        );
        audit(tx, ctx, {
          action: 'operators.create',
          resourceType: 'operator',
          resourceId: operatorId,
          operatorId,
          crossTenant: true,
          after: { ...operatorSummary(operator), initialAdminUid: adminUid },
        });
        return { id: operatorId, status, initialAdminUid: adminUid, cv };
      },
      { idempotency: idem },
    );
  }

  if (committed.status === OperatorStatus.ACTIVE) {
    await applyAuthUpdates(
      deps,
      [
        {
          uid: committed.initialAdminUid,
          role: Role.OPERATOR_ADMIN,
          operatorId: committed.id,
          cv: committed.cv,
        },
      ],
      { setClaims: true },
    );
  }
  return {
    id: committed.id,
    status: committed.status,
    initialAdminUid: committed.initialAdminUid,
    passwordSetupLink: await deps.authAdmin.passwordSetupLink(initialAdmin.email),
  };
}

// ---------------------------------------------------------------- approve / suspend / reactivate

export async function approveOperator(
  deps: Deps,
  ctx: ServiceCtx,
  input: { operatorId: string; note?: string | null | undefined },
): Promise<{ id: string; status: OperatorStatus }> {
  const { actor } = ctx;
  const updates: ClaimsUpdate[] = [];

  const result = await deps.store.runTransaction(async (tx) => {
    updates.length = 0; // the callback may be retried
    const now = nowOf(deps);
    const operator = await loadOperator(tx, input.operatorId);
    const admins = await tx.query<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, [
      { field: 'operatorId', op: '==', value: operator.id },
      { field: 'role', op: '==', value: Role.OPERATOR_ADMIN },
    ]);
    const users = new Map<string, UserDoc | null>();
    for (const a of admins) users.set(a.uid, await tx.get<UserDoc>(Collections.USERS, a.uid));

    if (operator.status === OperatorStatus.ACTIVE) {
      // NATURAL idempotency: also re-issue claims for active admins (recovers a failed first run).
      for (const a of admins) {
        const u = users.get(a.uid);
        if (a.status === UserStatus.ACTIVE && u && u.status === UserStatus.ACTIVE) {
          updates.push({ uid: a.uid, role: u.role, operatorId: operator.id, cv: u.claimsVersion });
        }
      }
      return { id: operator.id, status: operator.status };
    }
    assertTransition('operator', OPERATOR_TRANSITIONS, operator.status, OperatorStatus.ACTIVE);
    if (operator.status !== OperatorStatus.PENDING_APPROVAL) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        'Only pending operators can be approved',
      );
    }

    tx.update(Collections.OPERATORS, operator.id, {
      status: OperatorStatus.ACTIVE,
      statusReason: input.note ?? null,
      approvedAt: now,
      approvedBy: actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    for (const a of admins) {
      if (a.status !== UserStatus.INVITED) continue;
      const existing = users.get(a.uid) ?? null;
      const cv = (existing?.claimsVersion ?? 0) + 1;
      const userDoc = staffUserDoc(existing, {
        uid: a.uid,
        role: Role.OPERATOR_ADMIN,
        operatorId: operator.id,
        status: UserStatus.ACTIVE,
        displayName: existing?.displayName || a.displayName,
        phoneE164: a.phoneE164,
        email: a.email,
        claimsVersion: cv,
        actorUid: actor.uid,
        now,
      });
      tx.set(Collections.USERS, a.uid, userDoc as unknown as Record<string, unknown>);
      tx.update(Collections.OPERATOR_EMPLOYEES, a.uid, {
        status: UserStatus.ACTIVE,
        updatedAt: now,
        updatedBy: actor.uid,
      });
      updates.push({ uid: a.uid, role: Role.OPERATOR_ADMIN, operatorId: operator.id, cv });
    }
    audit(tx, ctx, {
      action: 'operators.approve',
      resourceType: 'operator',
      resourceId: operator.id,
      operatorId: operator.id,
      crossTenant: true,
      before: { status: operator.status },
      after: { status: OperatorStatus.ACTIVE },
      reason: input.note ?? null,
    });
    return { id: operator.id, status: OperatorStatus.ACTIVE as OperatorStatus };
  });

  await applyAuthUpdates(deps, updates, { setClaims: true });
  return result;
}

async function setOperatorStatus(
  deps: Deps,
  ctx: ServiceCtx,
  input: { operatorId: string; reason: string },
  from: OperatorStatus,
  to: OperatorStatus,
  action: string,
): Promise<{ id: string; status: OperatorStatus }> {
  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const operator = await loadOperator(tx, input.operatorId);
    if (operator.status === to) return { id: operator.id, status: operator.status };
    assertTransition('operator', OPERATOR_TRANSITIONS, operator.status, to);
    if (operator.status !== from) {
      throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, `Operator must be ${from}`, {
        from: operator.status,
        to,
      });
    }
    tx.update(Collections.OPERATORS, operator.id, {
      status: to,
      statusReason: input.reason,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    audit(tx, ctx, {
      action,
      resourceType: 'operator',
      resourceId: operator.id,
      operatorId: operator.id,
      crossTenant: true,
      before: { status: operator.status },
      after: { status: to },
      reason: input.reason,
    });
    return { id: operator.id, status: to };
  });
}

export const suspendOperator = (
  deps: Deps,
  ctx: ServiceCtx,
  input: { operatorId: string; reason: string },
) =>
  setOperatorStatus(
    deps,
    ctx,
    input,
    OperatorStatus.ACTIVE,
    OperatorStatus.SUSPENDED,
    'operators.suspend',
  );

export const reactivateOperator = (
  deps: Deps,
  ctx: ServiceCtx,
  input: { operatorId: string; reason: string },
) =>
  setOperatorStatus(
    deps,
    ctx,
    input,
    OperatorStatus.SUSPENDED,
    OperatorStatus.ACTIVE,
    'operators.reactivate',
  );

// ---------------------------------------------------------------- update operator

export async function updateOperator(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateOperatorInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const operator = await loadOperator(tx, scope.operatorId);

    const slugChanged = input.slug !== undefined && input.slug !== operator.slug;
    const regChanged =
      input.registrationNumber !== undefined &&
      input.registrationNumber !== operator.registrationNumber;
    if ((slugChanged || regChanged) && !actor.isPlatform) {
      throw new AppError(
        AppErrorCode.PERMISSION_DENIED,
        'Only platform staff can change this field',
      );
    }
    const newSlug = input.slug ?? operator.slug;
    const newReg = input.registrationNumber ?? operator.registrationNumber;
    const oldKeys = operatorUniques(operator.id, operator.slug, operator.registrationNumber);
    const newKeys = operatorUniques(operator.id, newSlug, newReg);
    const changedKeys = newKeys.filter((_, i) => (i === 0 ? slugChanged : regChanged));
    await assertUniquesFree(tx, changedKeys, operator.id);

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const set = (field: keyof OperatorDoc, value: unknown): void => {
      if (value === undefined) return;
      const current = operator[field];
      if (JSON.stringify(current) === JSON.stringify(value)) return;
      before[field] = current;
      patch[field] = value;
    };
    set('name', input.name);
    set('tradingName', input.tradingName);
    set('slug', input.slug);
    set('registrationNumber', input.registrationNumber);
    set('tpin', input.tpin);
    set('roadServicePermitNumber', input.roadServicePermitNumber);
    set('contactEmail', input.contactEmail);
    set('contactPhoneE164', input.contactPhoneE164);
    set('physicalAddress', input.physicalAddress);
    set('logoPath', input.logoPath);
    if (input.settings) {
      const merged: OperatorSettings = { ...operator.settings };
      for (const [k, v] of Object.entries(input.settings)) {
        if (v !== undefined) (merged as unknown as Record<string, unknown>)[k] = v;
      }
      set('settings', merged);
    }
    if (Object.keys(patch).length === 0) return { id: operator.id };

    if (slugChanged) {
      releaseUniques(tx, [oldKeys[0] as UniqueSpec]);
      createUniques(tx, now, [newKeys[0] as UniqueSpec]);
    }
    if (regChanged) {
      releaseUniques(tx, [oldKeys[1] as UniqueSpec]);
      createUniques(tx, now, [newKeys[1] as UniqueSpec]);
    }
    tx.update(Collections.OPERATORS, operator.id, {
      ...patch,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'operators.update',
      resourceType: 'operator',
      resourceId: operator.id,
      operatorId: operator.id,
      crossTenant: scope.crossTenant,
      before,
      after: patch,
    });
    return { id: operator.id };
  });
}
