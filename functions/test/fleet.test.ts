import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  OperatorStatus,
  Role,
  uniqueKeyId,
  type BusDoc,
  type SeatLayoutDoc,
} from '@bus-it/shared';
import * as fleet from '../src/modules/fleet/service.js';
import { standardLayout } from '../src/modules/fleet/layout.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator, seedStaff } from './helpers/fixtures.js';
import { Instant } from '../src/lib/store.js';

let env: TestEnv;
const admin1 = () => actor(Role.OPERATOR_ADMIN, 'op1', 'admin-op1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin-op2');
const superAdmin = () => actor(Role.PLATFORM_SUPER_ADMIN, null, 'super');
const layout = () => standardLayout({ name: '2x2', sides: [2, 2], seatRows: 10 });

const busInput = (layoutId: string, over: Record<string, unknown> = {}) => ({
  registrationNumber: 'ABC 1234',
  fleetNumber: 'F01',
  make: 'Yutong',
  model: 'ZK6',
  year: 2022 as number | null,
  seatLayoutId: layoutId,
  busType: 'LUXURY' as const,
  amenities: [] as never[],
  defaultDriverUid: null,
  defaultConductorUid: null,
  photoPath: null,
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
});

async function newLayout(ctx = admin1()) {
  return fleet.createSeatLayout(env.deps, ctx, { layout: layout() });
}

describe('seat layouts', () => {
  it('creates a layout with derived seat count and an audit entry', async () => {
    const out = await newLayout();
    expect(out.seatCount).toBe(40);
    const doc = env.store.peek<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, out.id)!;
    expect(doc).toMatchObject({ operatorId: 'op1', version: 1, inUse: false, seatCount: 40 });
    const [a] = env.store.audits();
    expect(a).toMatchObject({
      action: 'fleet.createSeatLayout',
      operatorId: 'op1',
      crossTenant: false,
      actorUid: 'admin-op1',
    });
  });

  it('platform must pass targetOperatorId, and the access is audited cross-tenant', async () => {
    await expect(
      fleet.createSeatLayout(env.deps, superAdmin(), { layout: layout() }),
    ).rejects.toMatchObject({
      code: AppErrorCode.VALIDATION_FAILED,
    });
    const out = await fleet.createSeatLayout(env.deps, superAdmin(), {
      targetOperatorId: 'op1',
      layout: layout(),
    });
    expect(env.store.peek<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, out.id)?.operatorId).toBe('op1');
    expect(env.store.audits()[0]).toMatchObject({
      crossTenant: true,
      actorRole: Role.PLATFORM_SUPER_ADMIN,
    });
  });

  it('operator passing another operator id gets TENANT_MISMATCH', async () => {
    await expect(
      fleet.createSeatLayout(env.deps, admin1(), { targetOperatorId: 'op2', layout: layout() }),
    ).rejects.toMatchObject({ code: AppErrorCode.TENANT_MISMATCH });
  });

  it('rejects invalid layouts server-side', async () => {
    const bad = { ...layout(), cells: layout().cells.filter((c) => c.type !== 'DRIVER') };
    await expect(fleet.createSeatLayout(env.deps, admin1(), { layout: bad })).rejects.toMatchObject(
      {
        code: AppErrorCode.VALIDATION_FAILED,
      },
    );
  });

  it('other tenants see NOT_FOUND', async () => {
    const { id } = await newLayout();
    await expect(
      fleet.updateSeatLayout(env.deps, admin2(), { layoutId: id, layout: layout() }),
    ).rejects.toMatchObject({ code: AppErrorCode.NOT_FOUND });
  });

  it('updates unused layouts in place and syncs bus capacity', async () => {
    const { id } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(id));
    expect(bus.seatingCapacity).toBe(40);
    const out = await fleet.updateSeatLayout(env.deps, admin1(), {
      layoutId: id,
      layout: standardLayout({ name: 'smaller', sides: [2, 2], seatRows: 5 }),
    });
    expect(out).toMatchObject({ id, seatCount: 20, createdNewVersion: false });
    expect(env.store.peek<BusDoc>(Collections.BUSES, bus.id)?.seatingCapacity).toBe(20);
  });

  it('never mutates an in-use layout: creates version+1', async () => {
    const { id } = await newLayout();
    env.store.seed(Collections.SEAT_LAYOUTS, id, {
      ...env.store.peek<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, id)!,
      inUse: true,
    });
    const out = await fleet.updateSeatLayout(env.deps, admin1(), {
      layoutId: id,
      layout: standardLayout({ name: 'v2', sides: [2, 3], seatRows: 4 }),
    });
    expect(out.createdNewVersion).toBe(true);
    expect(out.id).not.toBe(id);
    const old = env.store.peek<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, id)!;
    const next = env.store.peek<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, out.id)!;
    expect(old.seatCount).toBe(40);
    expect(next).toMatchObject({ version: 2, previousLayoutId: id, inUse: false, seatCount: 20 });
  });
});

describe('buses and uniqueness keys', () => {
  it('creates a bus, derives capacity from the layout and writes both unique keys', async () => {
    const { id: layoutId } = await newLayout();
    const out = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    expect(out.seatingCapacity).toBe(40);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'busReg__global__ABC1234')).toBe(true);
    expect(env.store.has(Collections.UNIQUE_KEYS, uniqueKeyId('fleetNo', 'op1', 'F01'))).toBe(true);
    expect(env.store.audits().map((a) => a.action)).toContain('fleet.createBus');
  });

  it('plates are globally unique (even across operators, spacing/case-insensitive)', async () => {
    const { id: l1 } = await newLayout();
    const { id: l2 } = await newLayout(admin2());
    await fleet.createBus(env.deps, admin1(), busInput(l1));
    await expect(
      fleet.createBus(
        env.deps,
        admin2(),
        busInput(l2, { registrationNumber: 'abc-1234', fleetNumber: 'X' }),
      ),
    ).rejects.toMatchObject({ code: AppErrorCode.DUPLICATE_BUS_REGISTRATION });
    // failed create leaves nothing behind
    expect(env.store.all(Collections.BUSES)).toHaveLength(1);
  });

  it('fleet numbers are unique per operator only', async () => {
    const { id: l1 } = await newLayout();
    const { id: l2 } = await newLayout(admin2());
    await fleet.createBus(env.deps, admin1(), busInput(l1));
    await expect(
      fleet.createBus(env.deps, admin1(), busInput(l1, { registrationNumber: 'BAG 1' })),
    ).rejects.toMatchObject({ code: AppErrorCode.DUPLICATE_FLEET_NUMBER });
    await expect(
      fleet.createBus(env.deps, admin2(), busInput(l2, { registrationNumber: 'BAG 2' })),
    ).resolves.toBeTruthy();
  });

  it('plate/fleet change re-points keys in the same transaction', async () => {
    const { id: layoutId } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    await fleet.updateBus(env.deps, admin1(), {
      busId: bus.id,
      registrationNumber: 'ZZZ 9',
      fleetNumber: 'F02',
    });
    expect(env.store.has(Collections.UNIQUE_KEYS, 'busReg__global__ABC1234')).toBe(false);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'busReg__global__ZZZ9')).toBe(true);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'fleetNo__op1__F01')).toBe(false);
    expect(env.store.has(Collections.UNIQUE_KEYS, 'fleetNo__op1__F02')).toBe(true);
    // old plate is free again
    const { id: l2 } = await newLayout(admin2());
    await expect(
      fleet.createBus(env.deps, admin2(), busInput(l2, { fleetNumber: 'A1' })),
    ).resolves.toBeTruthy();
  });

  it('updating to a plate held by another bus fails and changes nothing', async () => {
    const { id: layoutId } = await newLayout();
    const a = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    await fleet.createBus(
      env.deps,
      admin1(),
      busInput(layoutId, { registrationNumber: 'OTH 1', fleetNumber: 'F9' }),
    );
    await expect(
      fleet.updateBus(env.deps, admin1(), { busId: a.id, registrationNumber: 'OTH 1' }),
    ).rejects.toMatchObject({ code: AppErrorCode.DUPLICATE_BUS_REGISTRATION });
    expect(env.store.peek<BusDoc>(Collections.BUSES, a.id)?.registrationNumber).toBe('ABC 1234');
  });

  it('requires an ACTIVE operator', async () => {
    seedOperator(env.store, 'op3', OperatorStatus.SUSPENDED);
    const { id: layoutId } = await newLayout();
    await expect(
      fleet.createBus(env.deps, actor(Role.OPERATOR_ADMIN, 'op3'), busInput(layoutId)),
    ).rejects.toMatchObject({ code: AppErrorCode.OPERATOR_NOT_ACTIVE });
  });

  it('a layout of another operator is NOT_FOUND', async () => {
    const { id: foreign } = await newLayout(admin2());
    await expect(fleet.createBus(env.deps, admin1(), busInput(foreign))).rejects.toMatchObject({
      code: AppErrorCode.NOT_FOUND,
    });
  });

  it('default crew must be active crew of the same operator', async () => {
    const { id: layoutId } = await newLayout();
    seedStaff(env.store, 'drv1', Role.DRIVER, 'op1');
    seedStaff(env.store, 'drv2', Role.DRIVER, 'op2');
    seedStaff(env.store, 'agent1', Role.TICKET_AGENT, 'op1');
    await expect(
      fleet.createBus(env.deps, admin1(), busInput(layoutId, { defaultDriverUid: 'drv2' })),
    ).rejects.toMatchObject({ code: AppErrorCode.NOT_FOUND });
    await expect(
      fleet.createBus(env.deps, admin1(), busInput(layoutId, { defaultDriverUid: 'agent1' })),
    ).rejects.toMatchObject({ code: AppErrorCode.NOT_FOUND });
    await expect(
      fleet.createBus(env.deps, admin1(), busInput(layoutId, { defaultDriverUid: 'drv1' })),
    ).resolves.toBeTruthy();
  });

  it('bus of another tenant is NOT_FOUND for updates and status changes', async () => {
    const { id: layoutId } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    await expect(
      fleet.updateBus(env.deps, admin2(), { busId: bus.id, make: 'x' }),
    ).rejects.toMatchObject({
      code: AppErrorCode.NOT_FOUND,
    });
    await expect(
      fleet.setBusStatus(env.deps, admin2(), {
        busId: bus.id,
        status: 'MAINTENANCE',
        reason: 'service',
      }),
    ).rejects.toMatchObject({ code: AppErrorCode.NOT_FOUND });
  });
});

describe('bus status', () => {
  it('follows the transition table and audits with the reason', async () => {
    const { id: layoutId } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    await fleet.setBusStatus(env.deps, admin1(), {
      busId: bus.id,
      status: 'MAINTENANCE',
      reason: 'service',
    });
    await fleet.setBusStatus(env.deps, admin1(), {
      busId: bus.id,
      status: 'RETIRED',
      reason: 'old',
    });
    expect(
      await codeOf(
        fleet.setBusStatus(env.deps, admin1(), { busId: bus.id, status: 'ACTIVE', reason: 'oops' }),
      ),
    ).toBe(AppErrorCode.INVALID_STATE_TRANSITION);
    const last = env.store.audits().filter((a) => a.action === 'fleet.setBusStatus');
    expect(last).toHaveLength(2);
    expect(last[1]).toMatchObject({
      reason: 'old',
      before: { status: 'MAINTENANCE' },
      after: { status: 'RETIRED' },
    });
  });

  it('is a no-op (no audit) when the status is unchanged', async () => {
    const { id: layoutId } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    const before = env.store.audits().length;
    await fleet.setBusStatus(env.deps, admin1(), {
      busId: bus.id,
      status: 'ACTIVE',
      reason: 'same',
    });
    expect(env.store.audits()).toHaveLength(before);
  });

  it('refuses to leave ACTIVE while non-cancelled future trips use the bus', async () => {
    const { id: layoutId } = await newLayout();
    const bus = await fleet.createBus(env.deps, admin1(), busInput(layoutId));
    const future = new Instant(Date.parse('2026-04-01T00:00:00Z'));
    env.store.seed(Collections.TRIPS, 't1', {
      busId: bus.id,
      departureAt: future,
      status: 'SCHEDULED',
    });
    await expect(
      fleet.setBusStatus(env.deps, admin1(), {
        busId: bus.id,
        status: 'MAINTENANCE',
        reason: 'service',
      }),
    ).rejects.toMatchObject({ code: AppErrorCode.RESOURCE_IN_USE });
    env.store.seed(Collections.TRIPS, 't1', {
      busId: bus.id,
      departureAt: future,
      status: 'CANCELLED',
    });
    await expect(
      fleet.setBusStatus(env.deps, admin1(), {
        busId: bus.id,
        status: 'MAINTENANCE',
        reason: 'service',
      }),
    ).resolves.toMatchObject({ status: 'MAINTENANCE' });
  });
});
