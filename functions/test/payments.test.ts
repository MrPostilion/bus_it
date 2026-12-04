import { beforeEach, describe, expect, it } from 'vitest';
import { AppErrorCode, Collections, Role, type CashierShiftDoc } from '@bus-it/shared';
import * as payments from '../src/modules/payments/service.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator, seedStation } from './helpers/fixtures.js';

let env: TestEnv;
const agent = () => actor(Role.TICKET_AGENT, 'op1', 'agent1');
const manager = () => actor(Role.OPERATOR_MANAGER, 'op1', 'mgr1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin-op2');

const openInput = (over: Record<string, unknown> = {}) => ({
  stationId: 'st1',
  openingFloatMinor: 50_000,
  idempotencyKey: crypto.randomUUID(),
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedStation(env.store, 'st1', 'lusaka', 'op1');
});

describe('payments-openShift', () => {
  it('opens a shift and claims the one-open-shift key', async () => {
    const out = await payments.openShift(env.deps, agent(), openInput());
    expect(env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, out.id)).toMatchObject({
      status: 'OPEN',
      agentUid: 'agent1',
      openingFloatMinor: 50_000,
      cashSalesMinor: 0,
      ticketsSold: 0,
    });
    expect(env.store.has(Collections.UNIQUE_KEYS, 'openShift__agent1__OPEN')).toBe(true);
    expect(env.store.audits().map((a) => a.action)).toContain('payments.openShift');
  });

  it('rejects a second open shift for the same agent', async () => {
    await payments.openShift(env.deps, agent(), openInput());
    expect(await codeOf(payments.openShift(env.deps, agent(), openInput()))).toBe(
      AppErrorCode.SHIFT_ALREADY_OPEN,
    );
  });

  it('rejects a station of another operator', async () => {
    seedStation(env.store, 'st2', 'ndola', 'op2');
    expect(
      await codeOf(payments.openShift(env.deps, agent(), openInput({ stationId: 'st2' }))),
    ).toBe(AppErrorCode.NOT_FOUND);
  });

  it('is idempotent for the same key and request', async () => {
    const input = openInput();
    const a = await payments.openShift(env.deps, agent(), input);
    const b = await payments.openShift(env.deps, agent(), input);
    expect(b.id).toBe(a.id);
    expect(env.store.all(Collections.CASHIER_SHIFTS)).toHaveLength(1);
  });
});

describe('payments-closeShift', () => {
  it('computes expected cash and variance from the float plus cash sales', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    env.store.seed(Collections.CASHIER_SHIFTS, id, {
      ...(env.store.peek(Collections.CASHIER_SHIFTS, id) as Record<string, unknown>),
      cashSalesMinor: 75_000,
      ticketsSold: 3,
    });
    const out = await payments.closeShift(env.deps, agent(), {
      shiftId: id,
      declaredCashMinor: 120_000,
    });
    expect(out).toEqual({
      id,
      expectedCashMinor: 125_000,
      declaredCashMinor: 120_000,
      varianceMinor: -5_000,
    });
    expect(env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, id)).toMatchObject({
      status: 'CLOSED',
      varianceMinor: -5_000,
    });
    expect(env.store.has(Collections.UNIQUE_KEYS, 'openShift__agent1__OPEN')).toBe(false);
  });

  it('reports a zero variance when the drawer balances', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    const out = await payments.closeShift(env.deps, agent(), {
      shiftId: id,
      declaredCashMinor: 50_000,
    });
    expect(out.varianceMinor).toBe(0);
  });

  it('rejects closing a shift that is not open', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    await payments.closeShift(env.deps, agent(), { shiftId: id, declaredCashMinor: 50_000 });
    expect(
      await codeOf(payments.closeShift(env.deps, agent(), { shiftId: id, declaredCashMinor: 1 })),
    ).toBe(AppErrorCode.SHIFT_NOT_OPEN);
  });

  it("hides another operator's shift behind NOT_FOUND", async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    expect(
      await codeOf(payments.closeShift(env.deps, admin2(), { shiftId: id, declaredCashMinor: 1 })),
    ).toBe(AppErrorCode.NOT_FOUND);
  });
});

describe('payments-reconcileShift', () => {
  it('moves a CLOSED shift to RECONCILED and audits it', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    await payments.closeShift(env.deps, agent(), { shiftId: id, declaredCashMinor: 50_000 });
    await payments.reconcileShift(env.deps, manager(), { shiftId: id, notes: 'checked' });
    expect(env.store.peek<CashierShiftDoc>(Collections.CASHIER_SHIFTS, id)).toMatchObject({
      status: 'RECONCILED',
      reconciledBy: 'mgr1',
      notes: 'checked',
    });
    expect(env.store.audits().map((a) => a.action)).toContain('payments.reconcileShift');
  });

  it('rejects reconciling an OPEN shift (state machine)', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    expect(await codeOf(payments.reconcileShift(env.deps, manager(), { shiftId: id }))).toBe(
      AppErrorCode.INVALID_STATE_TRANSITION,
    );
  });

  it('is tenant isolated', async () => {
    const { id } = await payments.openShift(env.deps, agent(), openInput());
    await payments.closeShift(env.deps, agent(), { shiftId: id, declaredCashMinor: 50_000 });
    expect(await codeOf(payments.reconcileShift(env.deps, admin2(), { shiftId: id }))).toBe(
      AppErrorCode.NOT_FOUND,
    );
  });
});
