import { describe, expect, it } from 'vitest';
import { createSeatLayoutInput } from '../src/schemas/fleet.js';
import { createRouteInput } from '../src/schemas/routes.js';
import { inviteEmployeeInput } from '../src/schemas/employees.js';
import { uniqueKeyId } from '../src/collections.js';
import { encodeGeohash, haversineMetres } from '../src/geo.js';
import { lusakaDateKey } from '../src/time.js';
import { CALLABLES } from '../src/callables.js';
import { BRAND } from '../src/brand.js';

/** 2x2 coach: driver at (0,0), seats in cols 0,1,3,4 with aisle col 2. */
function layout2x2(rows: number) {
  const cells: Array<Record<string, unknown>> = [
    { row: 0, col: 0, type: 'DRIVER' },
    { row: 0, col: 4, type: 'DOOR' },
  ];
  for (let r = 1; r < rows; r++) {
    for (const [c, letter] of [
      [0, 'A'],
      [1, 'B'],
      [3, 'C'],
      [4, 'D'],
    ] as const) {
      cells.push({
        row: r,
        col: c,
        type: 'SEAT',
        seatLabel: `${r}${letter}`,
        isWindow: c === 0 || c === 4,
      });
    }
    cells.push({ row: r, col: 2, type: 'AISLE' });
  }
  return { name: '2x2 standard', rows, columns: 5, cells };
}

describe('seat layout schema', () => {
  it('accepts a 2x2 layout', () => {
    const r = createSeatLayoutInput.safeParse({ layout: layout2x2(13) });
    expect(r.success).toBe(true);
  });
  it('rejects duplicate labels and missing driver', () => {
    const l = layout2x2(3);
    l.cells = l.cells.filter((c) => c.type !== 'DRIVER');
    l.cells.push({ row: 0, col: 1, type: 'SEAT', seatLabel: '1A' });
    const r = createSeatLayoutInput.safeParse({ layout: l });
    expect(r.success).toBe(false);
    const messages = r.success ? [] : r.error.issues.map((i) => i.message);
    expect(messages.some((m) => m.includes('Duplicate seat label'))).toBe(true);
    expect(messages.some((m) => m.includes('DRIVER'))).toBe(true);
  });
  it('rejects unknown fields (strict)', () => {
    expect(createSeatLayoutInput.safeParse({ layout: layout2x2(3), operatorId: 'x' }).success).toBe(
      false,
    );
  });
});

describe('route schema', () => {
  const stops = [
    {
      stopId: 's1',
      stationId: 'lsk',
      arrivalOffsetMinutes: 0,
      departureOffsetMinutes: 0,
      distanceFromOriginKm: 0,
      allowBoarding: true,
      allowAlighting: false,
    },
    {
      stopId: 's2',
      stationId: 'kbw',
      arrivalOffsetMinutes: 120,
      departureOffsetMinutes: 130,
      distanceFromOriginKm: 140,
      allowBoarding: true,
      allowAlighting: true,
    },
    {
      stopId: 's3',
      stationId: 'ndl',
      arrivalOffsetMinutes: 300,
      departureOffsetMinutes: 300,
      distanceFromOriginKm: 320,
      allowBoarding: false,
      allowAlighting: true,
    },
  ];
  it('accepts a valid route with intermediate stop', () => {
    const r = createRouteInput.safeParse({
      route: {
        code: 'lsk-ndl',
        name: 'Lusaka - Ndola',
        stops,
        fares: [
          { fromStopId: 's1', toStopId: 's3', amountMinor: 25000 },
          { fromStopId: 's2', toStopId: 's3', amountMinor: 15000 },
        ],
      },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.route.code).toBe('LSK-NDL');
  });
  it('requires an origin-destination fare and forward fares', () => {
    const r = createRouteInput.safeParse({
      route: {
        code: 'X1',
        name: 'x',
        stops,
        fares: [{ fromStopId: 's3', toStopId: 's2', amountMinor: 100 }],
      },
    });
    expect(r.success).toBe(false);
  });
  it('rejects float money', () => {
    const r = createRouteInput.safeParse({
      route: {
        code: 'X1',
        name: 'x',
        stops,
        fares: [{ fromStopId: 's1', toStopId: 's3', amountMinor: 250.5 }],
      },
    });
    expect(r.success).toBe(false);
  });
});

describe('employee invite', () => {
  it('requires phone for crew and email for office roles', () => {
    const key = '3f1e2b9c-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
    expect(
      inviteEmployeeInput.safeParse({ role: 'DRIVER', displayName: 'A', idempotencyKey: key })
        .success,
    ).toBe(false);
    expect(
      inviteEmployeeInput.safeParse({
        role: 'DRIVER',
        displayName: 'A',
        phoneE164: '+260971234567',
        idempotencyKey: key,
      }).success,
    ).toBe(true);
    expect(
      inviteEmployeeInput.safeParse({
        role: 'TICKET_AGENT',
        displayName: 'A',
        phoneE164: '+260971234567',
        idempotencyKey: key,
      }).success,
    ).toBe(false);
  });
});

describe('misc helpers', () => {
  it('builds normalised unique keys', () => {
    expect(uniqueKeyId('busReg', 'global', 'abc 1234')).toBe('busReg__global__ABC1234');
    expect(uniqueKeyId('fleetNo', 'op1', 'f-07')).toBe('fleetNo__op1__F07');
  });
  it('encodes geohash and distance', () => {
    expect(encodeGeohash({ lat: 57.64911, lng: 10.40744 }, 11)).toBe('u4pruydqqvj');
    const lusakaToNdola = haversineMetres(
      { lat: -15.4167, lng: 28.2833 },
      { lat: -12.9587, lng: 28.6366 },
    );
    expect(Math.round(lusakaToNdola / 1000)).toBeGreaterThan(260);
    expect(Math.round(lusakaToNdola / 1000)).toBeLessThan(290);
  });
  it('uses Africa/Lusaka for business dates', () => {
    expect(lusakaDateKey(new Date('2026-12-10T22:30:00Z'))).toBe('2026-12-11');
    expect(lusakaDateKey(new Date('2026-12-10T21:59:00Z'))).toBe('2026-12-10');
  });
  it('callable names follow <module>-<action>', () => {
    for (const [name, def] of Object.entries(CALLABLES)) {
      expect(name.startsWith(`${def.module}-`)).toBe(true);
    }
  });
  it('defaults the brand name', () => {
    expect(BRAND.name).toBe('Bus-It');
  });
});
