/**
 * Week 3 boarding: scan pipeline, exactly-once boarding, manifest and offline sync.
 * Unit tests over the in-memory store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BoardingReason,
  BoardingResult,
  Collections,
  Role,
  TicketStatus,
  type BoardingEventDoc,
  type TicketDoc,
  type TripDoc,
} from '@bus-it/shared';
import * as boarding from '../src/modules/boarding/service.js';
import { generateKeyPair, setQrKeyPairForTests, signTicketToken } from '../src/lib/qr.js';
import { tripBoardingEventsPath } from '../src/lib/paths.js';
import { actor, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';
import { seedTrip } from './helpers/week2.js';

let env: TestEnv;
const conductor = () => actor(Role.CONDUCTOR, 'op1', 'cond1');
const otherOperator = () => actor(Role.CONDUCTOR, 'op2', 'cond2');

const seedTicket = (over: Partial<TicketDoc> = {}): TicketDoc => {
  const id = over.id ?? 'tk1';
  const doc = {
    id,
    ticketNumber: 'T-0001',
    bookingId: 'bk1',
    bookingReference: 'BK0001',
    operatorName: 'Operator op1',
    tripId: 't1',
    customerUid: 'cust1',
    contactPhoneE164: '+260970000001',
    passengerName: 'Chanda Mwale',
    seatLabel: '1A',
    fromCityName: 'lusaka',
    toCityName: 'ndola',
    boardingStopId: 's1',
    boardingStationName: 'st1',
    alightingStopId: 's3',
    departureAt: new Date('2026-03-02T06:00:00.000Z'),
    busRegistration: 'ABC 1',
    amountPaidMinor: 25_000,
    currency: 'ZMW',
    status: TicketStatus.ISSUED,
    qrToken: signTicketToken({ t: id, r: 't1', i: 1_772_000_000 }),
    qrKid: 'test-1',
    boardedAt: null,
    boardingEventId: null,
    reprintCount: 0,
    lastPrintedAt: null,
    schemaVersion: 1,
    operatorId: 'op1',
    createdAt: new Date('2026-03-01T08:00:00.000Z'),
    createdBy: 'cust1',
    updatedAt: new Date('2026-03-01T08:00:00.000Z'),
    updatedBy: 'cust1',
    ...over,
  } as unknown as TicketDoc;
  env.store.seed(Collections.TICKETS, id, doc);
  return doc;
};

const scanInput = (over: Record<string, unknown> = {}) => ({
  tripId: 't1',
  qrToken: 'placeholder',
  stopId: 's1',
  deviceId: 'dev1',
  scannedAt: '2026-03-02T05:50:00.000Z',
  ...over,
});

const events = (): BoardingEventDoc[] =>
  env.store.all<BoardingEventDoc>(tripBoardingEventsPath('t1'));

beforeEach(() => {
  setQrKeyPairForTests(generateKeyPair('test-1'));
  env = makeEnv('2026-03-02T05:50:00.000Z');
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedTrip(env.store, 't1', 'op1');
});

describe('boarding-validateScan', () => {
  it('boards a valid ticket GREEN and marks it BOARDED', async () => {
    const ticket = seedTicket();
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken }),
    );
    expect(out).toMatchObject({
      result: BoardingResult.GREEN,
      reason: BoardingReason.VALID,
      ticketId: 'tk1',
      seatLabel: '1A',
      passengerDisplayName: 'Chanda M.',
    });
    expect(env.store.peek<TicketDoc>(Collections.TICKETS, 'tk1')).toMatchObject({
      status: TicketStatus.BOARDED,
    });
    expect(events()).toHaveLength(1);
  });

  it('rejects a second scan as ALREADY_BOARDED and does not board twice', async () => {
    const ticket = seedTicket();
    await boarding.validateScan(env.deps, conductor(), scanInput({ qrToken: ticket.qrToken }));
    const second = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken }),
    );
    expect(second).toMatchObject({
      result: BoardingResult.RED,
      reason: BoardingReason.ALREADY_BOARDED,
    });
    expect(events()).toHaveLength(2);
  });

  it('rejects a tampered token as SIGNATURE_INVALID', async () => {
    const ticket = seedTicket();
    const tampered = `${ticket.qrToken.slice(0, -4)}AAAA`;
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: tampered }),
    );
    expect(out).toMatchObject({
      result: BoardingResult.RED,
      reason: BoardingReason.SIGNATURE_INVALID,
    });
    expect(env.store.peek<TicketDoc>(Collections.TICKETS, 'tk1')).toMatchObject({
      status: TicketStatus.ISSUED,
    });
  });

  it('rejects a token signed with an unknown key', async () => {
    const other = generateKeyPair('rotated-9');
    setQrKeyPairForTests(other);
    const ticket = seedTicket({
      qrToken: signTicketToken({ t: 'tk1', r: 't1', i: 1 }),
    });
    setQrKeyPairForTests(generateKeyPair('test-1'));
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken }),
    );
    expect(out).toMatchObject({ result: BoardingResult.RED, reason: BoardingReason.UNKNOWN_KEY });
  });

  it('rejects a ticket for another trip as WRONG_TRIP', async () => {
    const ticket = seedTicket({ tripId: 't2' });
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken }),
    );
    expect(out).toMatchObject({ result: BoardingResult.RED, reason: BoardingReason.WRONG_TRIP });
  });

  it('rejects a cancelled ticket', async () => {
    const ticket = seedTicket({ status: TicketStatus.CANCELLED });
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken }),
    );
    expect(out).toMatchObject({
      result: BoardingResult.RED,
      reason: BoardingReason.TICKET_CANCELLED,
    });
  });

  it('returns AMBER when boarding at a different stop', async () => {
    const ticket = seedTicket();
    const out = await boarding.validateScan(
      env.deps,
      conductor(),
      scanInput({ qrToken: ticket.qrToken, stopId: 's2' }),
    );
    expect(out).toMatchObject({
      result: BoardingResult.AMBER,
      reason: BoardingReason.BOARDING_POINT_MISMATCH,
    });
  });

  it('rejects a scan from another operator as NOT_FOUND', async () => {
    const ticket = seedTicket();
    await expect(
      boarding.validateScan(env.deps, otherOperator(), scanInput({ qrToken: ticket.qrToken })),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('boarding-manualBoard', () => {
  it('boards manually with an audited override', async () => {
    seedTicket();
    const out = await boarding.manualBoard(env.deps, conductor(), {
      tripId: 't1',
      ticketId: 'tk1',
      deviceId: 'dev1',
      note: 'Phone battery dead, ID checked',
    });
    expect(out).toMatchObject({
      result: BoardingResult.AMBER,
      reason: BoardingReason.MANUAL_OVERRIDE,
    });
    expect(env.store.audits().map((a) => a.action)).toContain('boarding.manualBoard');
  });

  it('refuses to board an already boarded ticket', async () => {
    seedTicket({ status: TicketStatus.BOARDED });
    await expect(
      boarding.manualBoard(env.deps, conductor(), {
        tripId: 't1',
        ticketId: 'tk1',
        deviceId: 'dev1',
        note: 'Duplicate attempt',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('boarding-getManifest', () => {
  it('counts boarded and total, excluding cancelled tickets', async () => {
    seedTicket({ id: 'tk1', seatLabel: '1A' });
    seedTicket({ id: 'tk2', seatLabel: '1B', status: TicketStatus.BOARDED });
    seedTicket({ id: 'tk3', seatLabel: '1C', status: TicketStatus.CANCELLED });
    const out = await boarding.getManifest(env.deps, conductor(), {
      targetOperatorId: 'op1',
      tripId: 't1',
    });
    expect(out.totalCount).toBe(2);
    expect(out.boardedCount).toBe(1);
    expect(out.entries.map((e) => e.seatLabel)).toEqual(['1A', '1B']);
  });

  it('hides another operator trip', async () => {
    await expect(
      boarding.getManifest(env.deps, otherOperator(), {
        targetOperatorId: 'op2',
        tripId: 't1',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('offline boarding', () => {
  it('designates a device, issues a signed manifest and syncs events idempotently', async () => {
    seedTicket({ id: 'tk1' });
    seedTicket({ id: 'tk2', seatLabel: '1B' });

    await boarding.designateOfflineDevice(env.deps, conductor(), {
      tripId: 't1',
      deviceId: 'dev1',
      replaceExisting: false,
    });
    const manifest = await boarding.downloadOfflineManifest(env.deps, conductor(), {
      tripId: 't1',
      deviceId: 'dev1',
    });
    expect(manifest.entries).toHaveLength(2);
    expect(manifest.manifestSignature.length).toBeGreaterThan(20);
    expect(manifest.publicKeys[0]?.kid).toBe('test-1');

    const payload = {
      tripId: 't1',
      deviceId: 'dev1',
      manifestVersion: manifest.manifestVersion,
      events: [
        {
          deviceSeq: 1,
          ticketId: 'tk1',
          qrToken: null,
          result: BoardingResult.GREEN,
          reason: BoardingReason.VALID,
          stopId: 's1',
          scannedAt: '2026-03-02T05:40:00.000Z',
          note: null,
        },
      ],
    };
    const first = await boarding.syncOfflineEvents(env.deps, conductor(), payload);
    expect(first).toMatchObject({ accepted: 1, duplicates: 0 });
    expect(env.store.peek<TicketDoc>(Collections.TICKETS, 'tk1')).toMatchObject({
      status: TicketStatus.BOARDED,
    });

    const replay = await boarding.syncOfflineEvents(env.deps, conductor(), payload);
    expect(replay).toMatchObject({ accepted: 0, duplicates: 1 });
    expect(events()).toHaveLength(1);
  });

  it('flags a conflict when the ticket was boarded online before sync', async () => {
    seedTicket({ id: 'tk1', status: TicketStatus.BOARDED });
    await boarding.designateOfflineDevice(env.deps, conductor(), {
      tripId: 't1',
      deviceId: 'dev1',
      replaceExisting: false,
    });
    const out = await boarding.syncOfflineEvents(env.deps, conductor(), {
      tripId: 't1',
      deviceId: 'dev1',
      manifestVersion: 1,
      events: [
        {
          deviceSeq: 1,
          ticketId: 'tk1',
          qrToken: null,
          result: BoardingResult.GREEN,
          reason: BoardingReason.VALID,
          stopId: 's1',
          scannedAt: '2026-03-02T05:40:00.000Z',
          note: null,
        },
      ],
    });
    expect(out.conflicts).toHaveLength(1);
    expect(events()[0]).toMatchObject({ syncConflict: true });
  });

  it('refuses a device that was not designated', async () => {
    await expect(
      boarding.downloadOfflineManifest(env.deps, conductor(), {
        tripId: 't1',
        deviceId: 'rogue',
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('refuses to replace a designated device without the flag', async () => {
    await boarding.designateOfflineDevice(env.deps, conductor(), {
      tripId: 't1',
      deviceId: 'dev1',
      replaceExisting: false,
    });
    await expect(
      boarding.designateOfflineDevice(env.deps, conductor(), {
        tripId: 't1',
        deviceId: 'dev2',
        replaceExisting: false,
      }),
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });
});

describe('displayNameOf', () => {
  it('keeps the first name and last initial only', () => {
    expect(boarding.displayNameOf('Chanda Mwale')).toBe('Chanda M.');
    expect(boarding.displayNameOf('Madonna')).toBe('Madonna');
    expect(boarding.displayNameOf('  ')).toBe('');
  });
});

describe('trip state', () => {
  it('keeps the seeded trip unchanged after a scan', async () => {
    const ticket = seedTicket();
    await boarding.validateScan(env.deps, conductor(), scanInput({ qrToken: ticket.qrToken }));
    expect(env.store.peek<TripDoc>(Collections.TRIPS, 't1')).toMatchObject({ id: 't1' });
  });
});
