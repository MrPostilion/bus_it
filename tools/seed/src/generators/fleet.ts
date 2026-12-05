/** Generator: seat layouts (several shapes), 15 buses, `scheduleLocks`, bus/fleet unique keys. */
import {
  Collections,
  GLOBAL_SCOPE,
  UniqueKeyKind,
  type Amenity,
  type BusDoc,
  type BusStatus,
  type BusType,
  type ScheduleLockDoc,
  type SeatCellType,
  type SeatLayoutCell,
  type SeatLayoutDoc,
} from '@bus-it/shared';
import { SEED_TS, audited, putTop, type SeedContext } from '../support.js';
import { crewUids } from './employees.js';
import { OPERATOR_SPECS } from './operators.js';
import { putUniqueKey } from './unique-keys.js';

type Col = 'S' | 'A';
interface LayoutShape {
  key: string;
  name: string;
  pattern: Col[];
  seatRows: number;
  /** Upper deck rows (double decker only). */
  upperRows?: number;
  /** Seat rows whose window seats are emergency exits. */
  exitRows: number[];
}

export const LAYOUT_SHAPES: Record<string, LayoutShape> = {
  std44: {
    key: 'std44',
    name: 'Standard 2x2 (44 seats)',
    pattern: ['S', 'S', 'A', 'S', 'S'],
    seatRows: 11,
    exitRows: [6],
  },
  semi60: {
    key: 'semi60',
    name: 'Semi-luxury 2x2 (60 seats)',
    pattern: ['S', 'S', 'A', 'S', 'S'],
    seatRows: 15,
    exitRows: [8],
  },
  lux42: {
    key: 'lux42',
    name: 'Luxury 2x1 (42 seats)',
    pattern: ['S', 'S', 'A', 'S'],
    seatRows: 14,
    exitRows: [7],
  },
  mini21: {
    key: 'mini21',
    name: 'Minibus 1x2 (21 seats)',
    pattern: ['S', 'A', 'S', 'S'],
    seatRows: 7,
    exitRows: [4],
  },
  dd56: {
    key: 'dd56',
    name: 'Double decker 2x2 (56 seats)',
    pattern: ['S', 'S', 'A', 'S', 'S'],
    seatRows: 6,
    upperRows: 8,
    exitRows: [3],
  },
};

export const layoutId = (opId: string, shape: string): string =>
  `lay-${opId.replace('op-', '')}-${shape}`;

function buildCells(shape: LayoutShape): {
  cells: SeatLayoutCell[];
  rows: number;
  columns: number;
  decks: number;
} {
  const columns = shape.pattern.length;
  const decks = shape.upperRows ? 2 : 1;
  const rows = 1 + Math.max(shape.seatRows, shape.upperRows ?? 0);
  const cells: SeatLayoutCell[] = [];
  const cell = (
    row: number,
    col: number,
    deck: number,
    type: SeatCellType,
    seatLabel: string | null,
    isEmergencyExit = false,
    isWindow = false,
  ): void => {
    cells.push({ row, col, deck, type, seatLabel, isEmergencyExit, isWindow });
  };
  // Row 0 on deck 0: boarding door on the left, driver on the right, empty between.
  for (let c = 0; c < columns; c++) {
    cell(0, c, 0, c === 0 ? 'DOOR' : c === columns - 1 ? 'DRIVER' : 'EMPTY', null);
  }
  const letters = 'ABCDE';
  const seatDeck = (deck: number, nRows: number, prefix: string): void => {
    for (let r = 1; r <= nRows; r++) {
      let li = 0;
      const seatCols = shape.pattern.map((p, i) => (p === 'S' ? i : -1)).filter((i) => i >= 0);
      const firstSeat = seatCols[0];
      const lastSeat = seatCols[seatCols.length - 1];
      for (let c = 0; c < columns; c++) {
        if (shape.pattern[c] === 'A') {
          cell(r, c, deck, 'AISLE', null);
        } else {
          const isWindow = c === firstSeat || c === lastSeat;
          const isExit = isWindow && shape.exitRows.includes(r) && deck === 0;
          cell(r, c, deck, 'SEAT', `${prefix}${r}${letters[li++]}`, isExit, isWindow);
        }
      }
    }
  };
  seatDeck(0, shape.seatRows, '');
  if (shape.upperRows) {
    // Upper deck: stairs at row 0 col 0, rest of row 0 empty, seats from row 1.
    for (let c = 0; c < columns; c++) cell(0, c, 1, c === 0 ? 'STAIRS' : 'EMPTY', null);
    seatDeck(1, shape.upperRows, 'U');
  }
  return { cells, rows, columns, decks };
}

export function seatLayoutFor(opId: string, shapeKey: string): SeatLayoutDoc {
  const shape = LAYOUT_SHAPES[shapeKey];
  if (!shape) throw new Error(`Unknown layout shape ${shapeKey}`);
  const { cells, rows, columns, decks } = buildCells(shape);
  const seatLabels = cells.filter((c) => c.type === 'SEAT').map((c) => c.seatLabel as string);
  return {
    id: layoutId(opId, shapeKey),
    operatorId: opId,
    name: shape.name,
    version: 1,
    previousLayoutId: null,
    decks,
    rows,
    columns,
    cells,
    seatLabels,
    seatCount: seatLabels.length,
    inUse: false,
    status: 'ACTIVE',
    ...audited(),
  };
}

interface BusSpec {
  op: string; // operator key
  fleet: string;
  plate: string;
  make: string;
  model: string;
  year: number;
  layout: string;
  type: BusType;
  amenities: Amenity[];
  status?: BusStatus;
}
const AC: Amenity[] = ['AIR_CONDITIONING', 'LUGGAGE_HOLD'];
const MID: Amenity[] = ['AIR_CONDITIONING', 'USB_CHARGING', 'LUGGAGE_HOLD', 'RECLINING_SEATS'];
const TOP: Amenity[] = [
  'AIR_CONDITIONING',
  'USB_CHARGING',
  'WIFI',
  'TV',
  'TOILET',
  'RECLINING_SEATS',
  'REFRESHMENTS',
  'LUGGAGE_HOLD',
];

/** 15 buses. Plates are FICTIONAL ("BZZ" is not a real Zambian series); not real vehicles. */
export const BUS_SPECS: readonly BusSpec[] = [
  {
    op: 'sunrise',
    fleet: 'F01',
    plate: 'BZZ 1001',
    make: 'Yutong',
    model: 'ZK6122H9',
    year: 2021,
    layout: 'semi60',
    type: 'SEMI_LUXURY',
    amenities: MID,
  },
  {
    op: 'sunrise',
    fleet: 'F02',
    plate: 'BZZ 1002',
    make: 'Yutong',
    model: 'ZK6122H9',
    year: 2021,
    layout: 'semi60',
    type: 'SEMI_LUXURY',
    amenities: MID,
  },
  {
    op: 'sunrise',
    fleet: 'F03',
    plate: 'BZZ 1003',
    make: 'Higer',
    model: 'KLQ6129',
    year: 2018,
    layout: 'std44',
    type: 'STANDARD',
    amenities: AC,
  },
  {
    op: 'sunrise',
    fleet: 'F04',
    plate: 'BZZ 1004',
    make: 'Higer',
    model: 'KLQ6129',
    year: 2018,
    layout: 'std44',
    type: 'STANDARD',
    amenities: AC,
  },
  {
    op: 'sunrise',
    fleet: 'F05',
    plate: 'BZZ 1005',
    make: 'Toyota',
    model: 'Coaster',
    year: 2016,
    layout: 'mini21',
    type: 'MINIBUS',
    amenities: ['AIR_CONDITIONING'],
  },
  {
    op: 'sunrise',
    fleet: 'F06',
    plate: 'BZZ 1006',
    make: 'Toyota',
    model: 'Coaster',
    year: 2015,
    layout: 'mini21',
    type: 'MINIBUS',
    amenities: [],
    status: 'MAINTENANCE',
  },
  {
    op: 'lynx',
    fleet: 'F01',
    plate: 'BZZ 2001',
    make: 'Scania',
    model: 'K360',
    year: 2022,
    layout: 'lux42',
    type: 'LUXURY',
    amenities: TOP,
  },
  {
    op: 'lynx',
    fleet: 'F02',
    plate: 'BZZ 2002',
    make: 'Scania',
    model: 'K360',
    year: 2022,
    layout: 'lux42',
    type: 'LUXURY',
    amenities: TOP,
  },
  {
    op: 'lynx',
    fleet: 'F03',
    plate: 'BZZ 2003',
    make: 'Higer',
    model: 'KLQ6129',
    year: 2019,
    layout: 'std44',
    type: 'STANDARD',
    amenities: AC,
  },
  {
    op: 'lynx',
    fleet: 'F04',
    plate: 'BZZ 2004',
    make: 'Higer',
    model: 'KLQ6129',
    year: 2019,
    layout: 'std44',
    type: 'STANDARD',
    amenities: AC,
  },
  {
    op: 'lynx',
    fleet: 'F05',
    plate: 'BZZ 2005',
    make: 'Marcopolo',
    model: 'Paradiso 1800 DD',
    year: 2020,
    layout: 'dd56',
    type: 'DOUBLE_DECKER',
    amenities: MID,
  },
  {
    op: 'meridian',
    fleet: 'F01',
    plate: 'BZZ 3001',
    make: 'Yutong',
    model: 'ZK6122H9',
    year: 2020,
    layout: 'semi60',
    type: 'SEMI_LUXURY',
    amenities: MID,
  },
  {
    op: 'meridian',
    fleet: 'F02',
    plate: 'BZZ 3002',
    make: 'Yutong',
    model: 'ZK6122H9',
    year: 2020,
    layout: 'semi60',
    type: 'SEMI_LUXURY',
    amenities: MID,
  },
  {
    op: 'meridian',
    fleet: 'F03',
    plate: 'BZZ 3003',
    make: 'Volvo',
    model: 'B11R',
    year: 2023,
    layout: 'lux42',
    type: 'LUXURY',
    amenities: TOP,
  },
  {
    op: 'meridian',
    fleet: 'F04',
    plate: 'BZZ 3004',
    make: 'Higer',
    model: 'KLQ6129',
    year: 2017,
    layout: 'std44',
    type: 'STANDARD',
    amenities: AC,
  },
];

export const busId = (opKey: string, fleet: string): string =>
  `bus-${opKey}-${fleet.toLowerCase()}`;

export function generateFleet(ctx: SeedContext): void {
  // Layouts: one doc per (operator, shape) actually used by that operator's buses.
  const needed = new Map<string, { opId: string; shape: string }>();
  for (const b of BUS_SPECS) {
    const op = OPERATOR_SPECS.find((o) => o.key === b.op);
    if (!op) throw new Error(`Unknown operator key ${b.op}`);
    needed.set(layoutId(op.id, b.layout), { opId: op.id, shape: b.layout });
  }
  const layouts = new Map<string, SeatLayoutDoc>();
  for (const { opId, shape } of needed.values()) {
    const layout = seatLayoutFor(opId, shape);
    layouts.set(layout.id, layout);
    putTop(ctx, Collections.SEAT_LAYOUTS, layout.id, layout);
  }

  const driverCursor: Record<string, number> = {};
  for (const b of BUS_SPECS) {
    const op = OPERATOR_SPECS.find((o) => o.key === b.op)!;
    const layout = layouts.get(layoutId(op.id, b.layout))!;
    const n = (driverCursor[b.op] = (driverCursor[b.op] ?? 0) + 1);
    // Live mode has no people: no default crew (and no CREW locks below).
    const driver = ctx.live ? null : (crewUids(b.op, 'driver')[(n - 1) % 3] ?? null);
    const conductor = ctx.live ? null : (crewUids(b.op, 'conductor')[(n - 1) % 3] ?? null);
    const id = busId(b.op, b.fleet);
    const bus: BusDoc = {
      id,
      operatorId: op.id,
      registrationNumber: b.plate,
      fleetNumber: b.fleet,
      make: b.make,
      model: b.model,
      year: b.year,
      seatingCapacity: layout.seatCount,
      seatLayoutId: layout.id,
      busType: b.type,
      amenities: b.amenities,
      status: b.status ?? 'ACTIVE',
      defaultDriverUid: driver,
      defaultConductorUid: conductor,
      photoPath: null,
      ...audited(),
    };
    putTop(ctx, Collections.BUSES, id, bus);
    putUniqueKey(
      ctx,
      UniqueKeyKind.BUS_REGISTRATION,
      GLOBAL_SCOPE,
      b.plate,
      Collections.BUSES,
      id,
      null,
    );
    putUniqueKey(ctx, UniqueKeyKind.FLEET_NUMBER, op.id, b.fleet, Collections.BUSES, id, op.id);

    // ADR 0019: scheduling serialises on one lock doc per bus (and per crew member below).
    const lock: ScheduleLockDoc = {
      operatorId: op.id,
      resourceType: 'BUS',
      resourceId: id,
      version: 0,
      updatedAt: SEED_TS,
    };
    putTop(ctx, Collections.SCHEDULE_LOCKS, `BUS__${id}`, lock);
  }

  // One CREW lock per driver and conductor (none in live mode: no people are seeded).
  for (const op of ctx.live ? [] : OPERATOR_SPECS) {
    for (const slug of ['driver', 'conductor'] as const) {
      for (const uid of crewUids(op.key, slug)) {
        const lock: ScheduleLockDoc = {
          operatorId: op.id,
          resourceType: 'CREW',
          resourceId: uid,
          version: 0,
          updatedAt: SEED_TS,
        };
        putTop(ctx, Collections.SCHEDULE_LOCKS, `CREW__${uid}`, lock);
      }
    }
  }
}
