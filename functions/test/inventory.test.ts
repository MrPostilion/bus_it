import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppErrorCode,
  Collections,
  MAX_SEATS_PER_BOOKING,
  Role,
  SeatStatus,
  holdSeatsInput,
  type SeatHoldDoc,
  type TripSeatDoc,
} from '@bus-it/shared';
import * as inventory from '../src/modules/inventory/service.js';
import { tripSeatsPath } from '../src/lib/paths.js';
import { Instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, T0, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedSeats, seedTrip } from './helpers/week2.js';

let env: TestEnv;
const customer = () => actor(Role.CUSTOMER, null, 'cust1');
const agent = () => actor(Role.TICKET_AGENT, 'op1', 'agent1');
const admin2 = () => actor(Role.OPERATOR_ADMIN, 'op2', 'admin-op2');

const holdInput = (over: Record<string, unknown> = {}) => ({
  tripId: 't1',
  seatLabels: ['1A', '1B'],
  boardingStopId: 's1',
  alightingStopId: 's3',
  idempotencyKey: crypto.randomUUID(),
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedTrip(env.store, 't1', 'op1');
  seedSeats(env.store, 't1', 'op1', ['1A', '1B', '1C', '1D']);
});

const seat = (label: string) =>
  env.store.peek<TripSeatDoc>(tripSeatsPath('t1'), label) as TripSeatDoc;

describe('inventory-holdSeats', () => {
  it('holds available seats, writes the hold and stamps the seats', async () => {
    const out = await inventory.holdSeats(env.deps, customer(), holdInput());
    expect(out.seatLabels).toEqual(['1A', '1B']);
    expect(out.fareMinorPerSeat).toBe(25_000);
    expect(out.subtotalMinor).toBe(50_000);
    const hold = env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, out.holdId)!;
    expect(hold).toMatchObject({ status: 'ACTIVE', holderUid: 'cust1', tripId: 't1' });
    expect(seat('1A')).toMatchObject({ status: SeatStatus.HELD, holdId: out.holdId, version: 1 });
  });

  it('treats an expired HELD seat as available inside the transaction', async () => {
    const past = new Instant(Date.parse(T0) - 60_000);
    env.store.seed(tripSeatsPath('t1'), '1A', {
      ...seat('1A'),
      status: SeatStatus.HELD,
      holdId: 'stale-hold',
      holdExpiresAt: past,
      version: 3,
    });
    const out = await inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1A'] }));
    expect(out.seatLabels).toEqual(['1A']);
    expect(seat('1A')).toMatchObject({ status: SeatStatus.HELD, holdId: out.holdId, version: 4 });
  });

  it('is all-or-nothing: one unavailable seat fails the whole hold and writes nothing', async () => {
    env.store.seed(tripSeatsPath('t1'), '1B', { ...seat('1B'), status: SeatStatus.BOOKED });
    const before = env.store.all(Collections.SEAT_HOLDS).length;
    const code = await codeOf(
      inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1A', '1B'] })),
    );
    expect(code).toBe(AppErrorCode.SEAT_UNAVAILABLE);
    expect(env.store.all(Collections.SEAT_HOLDS)).toHaveLength(before);
    expect(seat('1A')).toMatchObject({ status: SeatStatus.AVAILABLE, holdId: null });
  });

  it('reports every unavailable seat in meta.seats', async () => {
    env.store.seed(tripSeatsPath('t1'), '1C', { ...seat('1C'), status: SeatStatus.BLOCKED });
    try {
      await inventory.holdSeats(
        env.deps,
        customer(),
        holdInput({ seatLabels: ['1A', '1C', '1D'] }),
      );
      throw new Error('expected failure');
    } catch (e) {
      expect((e as { code: string }).code).toBe(AppErrorCode.SEAT_UNAVAILABLE);
      expect((e as { meta?: { seats?: string[] } }).meta?.seats).toEqual(['1C']);
    }
  });

  it('rejects more than MAX_SEATS_PER_BOOKING seats at the contract boundary', () => {
    const labels = ['1A', '1B', '1C', '1D', '2A', '2B', '2C'];
    expect(labels).toHaveLength(MAX_SEATS_PER_BOOKING + 1);
    const parsed = holdSeatsInput.safeParse(holdInput({ seatLabels: labels }));
    expect(parsed.success).toBe(false);
  });

  it('allows at most two live holds per user', async () => {
    await inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1A'] }));
    await inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1B'] }));
    const code = await codeOf(
      inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1C'] })),
    );
    expect(code).toBe(AppErrorCode.HOLD_LIMIT_EXCEEDED);
    expect(seat('1C')).toMatchObject({ status: SeatStatus.AVAILABLE });
  });

  it('ignores expired holds when counting the per-user limit', async () => {
    const past = new Instant(Date.parse(T0) - 60_000);
    for (const id of ['h1', 'h2']) {
      env.store.seed(Collections.SEAT_HOLDS, id, {
        id,
        operatorId: 'op1',
        tripId: 't1',
        holderUid: 'cust1',
        channel: 'ONLINE',
        seatLabels: ['1A'],
        boardingStopId: 's1',
        alightingStopId: 's3',
        status: 'ACTIVE',
        createdAt: past,
        expiresAt: past,
        maxExpiresAt: past,
        extended: false,
        bookingId: null,
        releasedAt: null,
        releaseReason: null,
        ttlAt: past,
      });
    }
    await expect(
      inventory.holdSeats(env.deps, customer(), holdInput({ seatLabels: ['1C'] })),
    ).resolves.toBeTruthy();
  });

  it('two holds on one seat: exactly one wins (sequential against the fake store)', async () => {
    const first = await inventory.holdSeats(
      env.deps,
      customer(),
      holdInput({ seatLabels: ['1A'] }),
    );
    expect(first.holdId).toBeTruthy();
    const code = await codeOf(
      inventory.holdSeats(
        env.deps,
        actor(Role.CUSTOMER, null, 'cust2'),
        holdInput({ seatLabels: ['1A'] }),
      ),
    );
    expect(code).toBe(AppErrorCode.SEAT_UNAVAILABLE);
    expect(seat('1A').holdId).toBe(first.holdId);
  });

  it('rejects a closed booking window and a non-bookable trip', async () => {
    seedTrip(env.store, 't2', 'op1', {
      bookingClosesAt: new Instant(Date.parse(T0) - 60_000),
    });
    seedSeats(env.store, 't2', 'op1', ['1A']);
    expect(
      await codeOf(
        inventory.holdSeats(env.deps, customer(), holdInput({ tripId: 't2', seatLabels: ['1A'] })),
      ),
    ).toBe(AppErrorCode.BOOKING_WINDOW_CLOSED);

    seedTrip(env.store, 't3', 'op1', { status: 'DRAFT', isPublic: false });
    seedSeats(env.store, 't3', 'op1', ['1A']);
    expect(
      await codeOf(
        inventory.holdSeats(env.deps, customer(), holdInput({ tripId: 't3', seatLabels: ['1A'] })),
      ),
    ).toBe(AppErrorCode.TRIP_NOT_BOOKABLE);
  });

  it('rejects an unknown trip with NOT_FOUND and a suspended operator', async () => {
    expect(
      await codeOf(
        inventory.holdSeats(
          env.deps,
          customer(),
          holdInput({ tripId: 'nope', seatLabels: ['1A'] }),
        ),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);

    seedOperator(env.store, 'op3', 'SUSPENDED' as never);
    seedTrip(env.store, 't4', 'op3');
    seedSeats(env.store, 't4', 'op3', ['1A']);
    expect(
      await codeOf(
        inventory.holdSeats(env.deps, customer(), holdInput({ tripId: 't4', seatLabels: ['1A'] })),
      ),
    ).toBe(AppErrorCode.OPERATOR_NOT_ACTIVE);
  });

  it('is idempotent for the same key and request', async () => {
    const input = holdInput();
    const a = await inventory.holdSeats(env.deps, customer(), input);
    const b = await inventory.holdSeats(env.deps, customer(), input);
    expect(b.holdId).toBe(a.holdId);
    expect(env.store.all(Collections.SEAT_HOLDS)).toHaveLength(1);
  });
});

describe('inventory-releaseHold', () => {
  it('releases the seats and marks the hold RELEASED', async () => {
    const out = await inventory.holdSeats(env.deps, customer(), holdInput());
    await inventory.releaseHold(env.deps, customer(), { holdId: out.holdId });
    expect(env.store.peek<SeatHoldDoc>(Collections.SEAT_HOLDS, out.holdId)?.status).toBe(
      'RELEASED',
    );
    expect(seat('1A')).toMatchObject({ status: SeatStatus.AVAILABLE, holdId: null });
  });

  it('is a no-op when already released', async () => {
    const out = await inventory.holdSeats(env.deps, customer(), holdInput());
    await inventory.releaseHold(env.deps, customer(), { holdId: out.holdId });
    await expect(
      inventory.releaseHold(env.deps, customer(), { holdId: out.holdId }),
    ).resolves.toEqual({ ok: true });
  });

  it("hides another user's hold behind NOT_FOUND", async () => {
    const out = await inventory.holdSeats(env.deps, customer(), holdInput());
    expect(
      await codeOf(
        inventory.releaseHold(env.deps, actor(Role.CUSTOMER, null, 'cust9'), {
          holdId: out.holdId,
        }),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
  });
});

describe('inventory-blockSeats', () => {
  it('blocks and unblocks available seats, audited', async () => {
    await inventory.blockSeats(env.deps, agent(), {
      tripId: 't1',
      seatLabels: ['1A'],
      blocked: true,
      reason: 'crew rest',
    });
    expect(seat('1A')).toMatchObject({ status: SeatStatus.BLOCKED, blockedReason: 'crew rest' });
    await inventory.blockSeats(env.deps, agent(), {
      tripId: 't1',
      seatLabels: ['1A'],
      blocked: false,
      reason: 'released',
    });
    expect(seat('1A')).toMatchObject({ status: SeatStatus.AVAILABLE, blockedReason: null });
    expect(env.store.audits().map((a) => a.action)).toContain('inventory.blockSeats');
  });

  it('refuses to block a booked seat', async () => {
    env.store.seed(tripSeatsPath('t1'), '1B', { ...seat('1B'), status: SeatStatus.BOOKED });
    expect(
      await codeOf(
        inventory.blockSeats(env.deps, agent(), {
          tripId: 't1',
          seatLabels: ['1B'],
          blocked: true,
          reason: 'nope',
        }),
      ),
    ).toBe(AppErrorCode.SEAT_UNAVAILABLE);
  });

  it('is tenant isolated: another operator sees NOT_FOUND', async () => {
    expect(
      await codeOf(
        inventory.blockSeats(env.deps, admin2(), {
          tripId: 't1',
          seatLabels: ['1A'],
          blocked: true,
          reason: 'nope',
        }),
      ),
    ).toBe(AppErrorCode.NOT_FOUND);
  });
});
