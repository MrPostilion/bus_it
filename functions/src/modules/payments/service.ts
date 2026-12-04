/**
 * Payments module service (Week 2 slice): cashier shifts.
 *
 * One OPEN shift per agent, enforced by `uniqueKeys/openShift__{uid}__OPEN` created and
 * released inside the same transaction as the shift status change (docs/adr/0014). Counter
 * cash sales increment `cashSalesMinor`/`ticketsSold` in the booking transaction, so the
 * expected cash at close is `openingFloatMinor + cashSalesMinor`.
 */
import type { closeShiftInput, openShiftInput, reconcileShiftInput } from '@bus-it/shared';
import {
  addMinor,
  AppErrorCode,
  assertTransition,
  CASHIER_SHIFT_TRANSITIONS,
  CashierShiftStatus,
  Collections,
  Permission,
  RecordStatus,
  subtractMinor,
  UniqueKeyKind,
  type CashierShiftDoc,
  type StationDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import {
  assertOperatorActive,
  assertUniquesFree,
  audit,
  createUniques,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  releaseUniques,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;
/** Parsed callable inputs (defaults applied) for the schemas without an exported type alias. */
type OpenShiftInput = z.infer<typeof openShiftInput>;
type CloseShiftInput = z.infer<typeof closeShiftInput>;
type ReconcileShiftInput = z.infer<typeof reconcileShiftInput>;
/** Value of the `openShift` uniqueness key: one OPEN shift per agent. */
const OPEN_SHIFT_VALUE = 'OPEN';

const openShiftUnique = (uid: string, shiftId: string, operatorId: string): UniqueSpec => ({
  kind: UniqueKeyKind.OPEN_CASHIER_SHIFT,
  scope: uid,
  value: OPEN_SHIFT_VALUE,
  ownerCollection: Collections.CASHIER_SHIFTS,
  ownerId: shiftId,
  operatorId,
  conflict: AppErrorCode.SHIFT_ALREADY_OPEN,
  label: 'Open cashier shift',
});

// ---------------------------------------------------------------- payments-openShift

export async function openShift(
  deps: Deps,
  ctx: ServiceCtx,
  input: OpenShiftInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor);
  const id = deps.newId();

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      assertOperatorActive(await loadOperator(tx, scope.operatorId));

      const station = await tx.get<StationDoc>(Collections.STATIONS, input.stationId);
      if (
        !station ||
        station.status !== RecordStatus.ACTIVE ||
        (station.operatorId !== null && station.operatorId !== scope.operatorId)
      ) {
        throw notFound('Station');
      }

      const uniques = [openShiftUnique(actor.uid, id, scope.operatorId)];
      await assertUniquesFree(tx, uniques);

      const shift: CashierShiftDoc = {
        id,
        operatorId: scope.operatorId,
        agentUid: actor.uid,
        stationId: station.id,
        status: CashierShiftStatus.OPEN,
        openedAt: now,
        closedAt: null,
        openingFloatMinor: input.openingFloatMinor,
        cashSalesMinor: 0,
        mobileMoneySalesMinor: 0,
        ticketsSold: 0,
        parcelsRegistered: 0,
        declaredCashMinor: null,
        varianceMinor: null,
        reconciledBy: null,
        reconciledAt: null,
        notes: null,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };
      tx.create(Collections.CASHIER_SHIFTS, id, asDoc(shift));
      createUniques(tx, now, uniques);
      audit(tx, ctx, {
        action: 'payments.openShift',
        resourceType: 'cashierShift',
        resourceId: id,
        operatorId: scope.operatorId,
        crossTenant: scope.crossTenant,
        after: {
          stationId: station.id,
          openingFloatMinor: input.openingFloatMinor,
          status: CashierShiftStatus.OPEN,
        },
      });
      return { id };
    },
    {
      idempotency: {
        uid: actor.uid,
        scope: 'payments-openShift',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

// ---------------------------------------------------------------- payments-closeShift

export interface CloseShiftResult {
  id: string;
  expectedCashMinor: number;
  declaredCashMinor: number;
  varianceMinor: number;
}

export async function closeShift(
  deps: Deps,
  ctx: ServiceCtx,
  input: CloseShiftInput,
): Promise<CloseShiftResult> {
  const { actor } = ctx;

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const shift = await tx.get<CashierShiftDoc>(Collections.CASHIER_SHIFTS, input.shiftId);
    if (!shift || actor.operatorId === null || shift.operatorId !== actor.operatorId) {
      throw notFound('Cashier shift');
    }
    const isOwner = shift.agentUid === actor.uid;
    const isReconciler = actor.permissions.has(Permission.CASHIER_SHIFT_RECONCILE);
    if (!isOwner && !isReconciler) throw notFound('Cashier shift');
    if (shift.status !== CashierShiftStatus.OPEN) {
      throw new AppError(AppErrorCode.SHIFT_NOT_OPEN, 'Shift is not open', {
        status: shift.status,
      });
    }
    assertTransition(
      'cashierShift',
      CASHIER_SHIFT_TRANSITIONS,
      shift.status,
      CashierShiftStatus.CLOSED,
    );

    const expectedCashMinor = addMinor(shift.openingFloatMinor, shift.cashSalesMinor);
    const varianceMinor = subtractMinor(input.declaredCashMinor, expectedCashMinor);

    tx.update(Collections.CASHIER_SHIFTS, shift.id, {
      status: CashierShiftStatus.CLOSED,
      closedAt: now,
      declaredCashMinor: input.declaredCashMinor,
      varianceMinor,
      notes: input.notes ?? shift.notes,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    releaseUniques(tx, [
      { kind: UniqueKeyKind.OPEN_CASHIER_SHIFT, scope: shift.agentUid, value: OPEN_SHIFT_VALUE },
    ]);
    audit(tx, ctx, {
      action: 'payments.closeShift',
      resourceType: 'cashierShift',
      resourceId: shift.id,
      operatorId: shift.operatorId,
      crossTenant: false,
      before: { status: shift.status },
      after: {
        status: CashierShiftStatus.CLOSED,
        expectedCashMinor,
        declaredCashMinor: input.declaredCashMinor,
        varianceMinor,
      },
    });
    return {
      id: shift.id,
      expectedCashMinor,
      declaredCashMinor: input.declaredCashMinor,
      varianceMinor,
    };
  });
}

// ---------------------------------------------------------------- payments-reconcileShift

export async function reconcileShift(
  deps: Deps,
  ctx: ServiceCtx,
  input: ReconcileShiftInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const shift = await getTenantDoc<CashierShiftDoc>(
      tx,
      Collections.CASHIER_SHIFTS,
      input.shiftId,
      scope.operatorId,
      'Cashier shift',
    );
    assertTransition(
      'cashierShift',
      CASHIER_SHIFT_TRANSITIONS,
      shift.status,
      CashierShiftStatus.RECONCILED,
    );

    tx.update(Collections.CASHIER_SHIFTS, shift.id, {
      status: CashierShiftStatus.RECONCILED,
      reconciledBy: actor.uid,
      reconciledAt: now,
      notes: input.notes ?? shift.notes,
      updatedAt: now,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'payments.reconcileShift',
      resourceType: 'cashierShift',
      resourceId: shift.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: shift.status },
      after: { status: CashierShiftStatus.RECONCILED },
    });
    return { id: shift.id };
  });
}
