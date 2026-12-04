/**
 * Fleet module service: seat layouts and buses. Uniqueness via uniqueKeys in the owning
 * transaction: plate global (busReg), fleet number per operator (fleetNo).
 */
import {
  AppErrorCode,
  assertTransition,
  BUS_TRANSITIONS,
  BusStatus,
  Collections,
  RecordStatus,
  Role,
  TripStatus,
  UniqueKeyKind,
  UserStatus,
  GLOBAL_SCOPE,
  type BusDoc,
  type CreateBusInput,
  type CreateSeatLayoutInput,
  type OperatorEmployeeDoc,
  type SeatLayoutDoc,
  type SetBusStatusInput,
  type TripDoc,
  type UpdateBusInput,
  type UpdateSeatLayoutInput,
} from '@bus-it/shared';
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
import type { Tx } from '../../lib/store.js';
import { capacityOf, layoutDocFields, validateLayout } from './layout.js';

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

export const plateUnique = (operatorId: string, busId: string, plate: string): UniqueSpec => ({
  kind: UniqueKeyKind.BUS_REGISTRATION,
  scope: GLOBAL_SCOPE,
  value: plate,
  ownerCollection: Collections.BUSES,
  ownerId: busId,
  operatorId,
  conflict: AppErrorCode.DUPLICATE_BUS_REGISTRATION,
  label: 'Registration number',
});

export const fleetNumberUnique = (
  operatorId: string,
  busId: string,
  fleetNumber: string,
): UniqueSpec => ({
  kind: UniqueKeyKind.FLEET_NUMBER,
  scope: operatorId,
  value: fleetNumber,
  ownerCollection: Collections.BUSES,
  ownerId: busId,
  operatorId,
  conflict: AppErrorCode.DUPLICATE_FLEET_NUMBER,
  label: 'Fleet number',
});

// ---------------------------------------------------------------- seat layouts

export async function createSeatLayout(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateSeatLayoutInput,
): Promise<{ id: string; seatCount: number }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const layout = validateLayout(input.layout);
  const id = deps.newId();

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const doc: SeatLayoutDoc = {
      id,
      operatorId: scope.operatorId,
      ...layoutDocFields(layout),
      version: 1,
      previousLayoutId: null,
      inUse: false,
      status: RecordStatus.ACTIVE,
      schemaVersion: 1,
      createdAt: now,
      createdBy: actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.create(Collections.SEAT_LAYOUTS, id, asDoc(doc));
    audit(tx, ctx, {
      action: 'fleet.createSeatLayout',
      resourceType: 'seatLayout',
      resourceId: id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      after: { name: layout.name, seatCount: layout.seatCount, version: 1 },
    });
    return { id, seatCount: layout.seatCount };
  });
}

/** In-use layouts are immutable: edits create version+1 and leave the old doc untouched. */
export async function updateSeatLayout(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateSeatLayoutInput,
): Promise<{ id: string; seatCount: number; createdNewVersion: boolean }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const layout = validateLayout(input.layout);
  const newId = deps.newId();

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const current = await getTenantDoc<SeatLayoutDoc>(
      tx,
      Collections.SEAT_LAYOUTS,
      input.layoutId,
      scope.operatorId,
      'Seat layout',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));

    if (current.inUse) {
      const doc: SeatLayoutDoc = {
        id: newId,
        operatorId: scope.operatorId,
        ...layoutDocFields(layout),
        version: current.version + 1,
        previousLayoutId: current.id,
        inUse: false,
        status: RecordStatus.ACTIVE,
        schemaVersion: 1,
        createdAt: now,
        createdBy: actor.uid,
        updatedAt: now,
        updatedBy: actor.uid,
      };
      tx.create(Collections.SEAT_LAYOUTS, newId, asDoc(doc));
      audit(tx, ctx, {
        action: 'fleet.updateSeatLayout',
        resourceType: 'seatLayout',
        resourceId: newId,
        operatorId: scope.operatorId,
        crossTenant: scope.crossTenant,
        before: { id: current.id, version: current.version, seatCount: current.seatCount },
        after: { id: newId, version: doc.version, seatCount: layout.seatCount },
      });
      return { id: newId, seatCount: layout.seatCount, createdNewVersion: true };
    }

    // Not in use: edit in place, and keep buses' derived capacity in sync.
    const buses = await tx.query<BusDoc>(Collections.BUSES, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'seatLayoutId', op: '==', value: current.id },
    ]);
    tx.update(Collections.SEAT_LAYOUTS, current.id, {
      ...layoutDocFields(layout),
      updatedAt: now,
      updatedBy: actor.uid,
    });
    for (const bus of buses) {
      tx.update(Collections.BUSES, bus.id, {
        seatingCapacity: capacityOf(layout),
        updatedAt: now,
        updatedBy: actor.uid,
      });
    }
    audit(tx, ctx, {
      action: 'fleet.updateSeatLayout',
      resourceType: 'seatLayout',
      resourceId: current.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { version: current.version, seatCount: current.seatCount },
      after: { version: current.version, seatCount: layout.seatCount },
    });
    return { id: current.id, seatCount: layout.seatCount, createdNewVersion: false };
  });
}

// ---------------------------------------------------------------- buses

async function loadActiveLayout(
  tx: Tx,
  operatorId: string,
  layoutId: string,
): Promise<SeatLayoutDoc> {
  const layout = await getTenantDoc<SeatLayoutDoc>(
    tx,
    Collections.SEAT_LAYOUTS,
    layoutId,
    operatorId,
    'Seat layout',
  );
  if (layout.status !== RecordStatus.ACTIVE) throw notFound('Seat layout');
  return layout;
}

/** Default crew must be ACTIVE employees of the same operator with the matching role. */
async function assertCrew(
  tx: Tx,
  operatorId: string,
  uid: string | null | undefined,
  role: Role,
): Promise<void> {
  if (!uid) return;
  const emp = await tx.get<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, uid);
  if (
    !emp ||
    emp.operatorId !== operatorId ||
    emp.role !== role ||
    emp.status !== UserStatus.ACTIVE
  ) {
    throw notFound('Crew member');
  }
}

export async function createBus(
  deps: Deps,
  ctx: ServiceCtx,
  input: CreateBusInput,
): Promise<{ id: string; seatingCapacity: number }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);
  const id = deps.newId();

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const layout = await loadActiveLayout(tx, scope.operatorId, input.seatLayoutId);
    await assertCrew(tx, scope.operatorId, input.defaultDriverUid, Role.DRIVER);
    await assertCrew(tx, scope.operatorId, input.defaultConductorUid, Role.CONDUCTOR);
    const uniques = [
      plateUnique(scope.operatorId, id, input.registrationNumber),
      fleetNumberUnique(scope.operatorId, id, input.fleetNumber),
    ];
    await assertUniquesFree(tx, uniques);

    const doc: BusDoc = {
      id,
      operatorId: scope.operatorId,
      registrationNumber: input.registrationNumber,
      fleetNumber: input.fleetNumber,
      make: input.make,
      model: input.model,
      year: input.year,
      seatingCapacity: capacityOf(layout),
      seatLayoutId: layout.id,
      busType: input.busType,
      amenities: input.amenities,
      status: BusStatus.ACTIVE,
      defaultDriverUid: input.defaultDriverUid,
      defaultConductorUid: input.defaultConductorUid,
      photoPath: input.photoPath,
      schemaVersion: 1,
      createdAt: now,
      createdBy: actor.uid,
      updatedAt: now,
      updatedBy: actor.uid,
    };
    tx.create(Collections.BUSES, id, asDoc(doc));
    createUniques(tx, now, uniques);
    audit(tx, ctx, {
      action: 'fleet.createBus',
      resourceType: 'bus',
      resourceId: id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      after: {
        registrationNumber: doc.registrationNumber,
        fleetNumber: doc.fleetNumber,
        seatingCapacity: doc.seatingCapacity,
        seatLayoutId: doc.seatLayoutId,
      },
    });
    return { id, seatingCapacity: doc.seatingCapacity };
  });
}

export async function updateBus(
  deps: Deps,
  ctx: ServiceCtx,
  input: UpdateBusInput,
): Promise<{ id: string }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const bus = await getTenantDoc<BusDoc>(
      tx,
      Collections.BUSES,
      input.busId,
      scope.operatorId,
      'Bus',
    );
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    if (bus.status === BusStatus.RETIRED) {
      throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, 'Retired buses cannot be edited');
    }

    const plateChanged =
      input.registrationNumber !== undefined && input.registrationNumber !== bus.registrationNumber;
    const fleetChanged = input.fleetNumber !== undefined && input.fleetNumber !== bus.fleetNumber;
    const newKeys: UniqueSpec[] = [];
    if (plateChanged)
      newKeys.push(plateUnique(scope.operatorId, bus.id, input.registrationNumber as string));
    if (fleetChanged)
      newKeys.push(fleetNumberUnique(scope.operatorId, bus.id, input.fleetNumber as string));
    await assertUniquesFree(tx, newKeys, bus.id);

    let capacity = bus.seatingCapacity;
    let layoutId = bus.seatLayoutId;
    if (input.seatLayoutId !== undefined && input.seatLayoutId !== bus.seatLayoutId) {
      const layout = await loadActiveLayout(tx, scope.operatorId, input.seatLayoutId);
      capacity = capacityOf(layout);
      layoutId = layout.id;
    }
    if (input.defaultDriverUid !== undefined) {
      await assertCrew(tx, scope.operatorId, input.defaultDriverUid, Role.DRIVER);
    }
    if (input.defaultConductorUid !== undefined) {
      await assertCrew(tx, scope.operatorId, input.defaultConductorUid, Role.CONDUCTOR);
    }

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const set = (field: keyof BusDoc, value: unknown): void => {
      if (value === undefined || JSON.stringify(bus[field]) === JSON.stringify(value)) return;
      before[field] = bus[field];
      patch[field] = value;
    };
    set('registrationNumber', input.registrationNumber);
    set('fleetNumber', input.fleetNumber);
    set('make', input.make);
    set('model', input.model);
    set('year', input.year);
    set('seatLayoutId', layoutId);
    set('seatingCapacity', capacity);
    set('busType', input.busType);
    set('amenities', input.amenities);
    set('defaultDriverUid', input.defaultDriverUid);
    set('defaultConductorUid', input.defaultConductorUid);
    set('photoPath', input.photoPath);
    if (Object.keys(patch).length === 0) return { id: bus.id };

    if (plateChanged) {
      releaseUniques(tx, [plateUnique(scope.operatorId, bus.id, bus.registrationNumber)]);
    }
    if (fleetChanged) {
      releaseUniques(tx, [fleetNumberUnique(scope.operatorId, bus.id, bus.fleetNumber)]);
    }
    createUniques(tx, now, newKeys);
    tx.update(Collections.BUSES, bus.id, { ...patch, updatedAt: now, updatedBy: actor.uid });
    audit(tx, ctx, {
      action: 'fleet.updateBus',
      resourceType: 'bus',
      resourceId: bus.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before,
      after: patch,
    });
    return { id: bus.id };
  });
}

const NON_BLOCKING_TRIP_STATUSES: readonly string[] = [TripStatus.CANCELLED, TripStatus.COMPLETED];

export async function setBusStatus(
  deps: Deps,
  ctx: ServiceCtx,
  input: SetBusStatusInput,
): Promise<{ id: string; status: BusStatus }> {
  const { actor } = ctx;
  const scope = requireTenant(actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const nowI = nowOf(deps);
    const bus = await getTenantDoc<BusDoc>(
      tx,
      Collections.BUSES,
      input.busId,
      scope.operatorId,
      'Bus',
    );
    if (bus.status === input.status) return { id: bus.id, status: bus.status };
    assertTransition('bus', BUS_TRANSITIONS, bus.status, input.status);

    if (bus.status === BusStatus.ACTIVE) {
      const trips = await tx.query<TripDoc>(Collections.TRIPS, [
        { field: 'busId', op: '==', value: bus.id },
        { field: 'departureAt', op: '>=', value: nowI },
      ]);
      if (trips.some((t) => !NON_BLOCKING_TRIP_STATUSES.includes(t.status))) {
        throw new AppError(AppErrorCode.RESOURCE_IN_USE, 'Bus has upcoming trips', {
          busId: bus.id,
        });
      }
    }
    tx.update(Collections.BUSES, bus.id, {
      status: input.status,
      updatedAt: nowI,
      updatedBy: actor.uid,
    });
    audit(tx, ctx, {
      action: 'fleet.setBusStatus',
      resourceType: 'bus',
      resourceId: bus.id,
      operatorId: scope.operatorId,
      crossTenant: scope.crossTenant,
      before: { status: bus.status },
      after: { status: input.status },
      reason: input.reason,
    });
    return { id: bus.id, status: input.status };
  });
}
