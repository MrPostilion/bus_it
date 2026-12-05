/**
 * Week 3 ticketing: ticket reads, tenant isolation, reprint and the PDF placeholder.
 * Unit tests over the in-memory store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Collections, Role, TicketStatus, type TicketDoc } from '@bus-it/shared';
import * as ticketing from '../src/modules/ticketing/service.js';
import { generateKeyPair, setQrKeyPairForTests, signTicketToken } from '../src/lib/qr.js';
import { actor, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOperator } from './helpers/fixtures.js';

let env: TestEnv;
const agent = () => actor(Role.TICKET_AGENT, 'op1', 'agent1');
const otherAgent = () => actor(Role.TICKET_AGENT, 'op2', 'agent2');
const customer = () => actor(Role.CUSTOMER, null, 'cust1');
const otherCustomer = () => actor(Role.CUSTOMER, null, 'cust2');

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
    fromCityName: 'Lusaka',
    toCityName: 'Ndola',
    boardingStopId: 's1',
    boardingStationName: 'Intercity',
    alightingStopId: 's3',
    departureAt: new Date('2026-03-02T06:00:00.000Z'),
    busRegistration: 'ABC 1',
    amountPaidMinor: 25_000,
    currency: 'ZMW',
    status: TicketStatus.ISSUED,
    qrToken: signTicketToken({ t: id, r: 't1', i: 1 }),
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

beforeEach(() => {
  setQrKeyPairForTests(generateKeyPair('test-1'));
  env = makeEnv();
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
});

describe('ticketing-getTicket', () => {
  it('returns the ticket to its owner', async () => {
    seedTicket();
    const out = await ticketing.getTicket(env.deps, customer(), { ticketId: 'tk1' });
    expect(out).toMatchObject({
      ticketId: 'tk1',
      seatLabel: '1A',
      currency: 'ZMW',
      amountPaidMinor: 25_000,
      departureAt: '2026-03-02T06:00:00.000Z',
    });
  });

  it('returns the ticket to staff of the operator', async () => {
    seedTicket();
    await expect(
      ticketing.getTicket(env.deps, agent(), { ticketId: 'tk1' }),
    ).resolves.toMatchObject({ ticketId: 'tk1' });
  });

  it('hides the ticket from another customer', async () => {
    seedTicket();
    await expect(
      ticketing.getTicket(env.deps, otherCustomer(), { ticketId: 'tk1' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('hides the ticket from another operator', async () => {
    seedTicket();
    await expect(
      ticketing.getTicket(env.deps, otherAgent(), { ticketId: 'tk1' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ticketing-retrieveTickets', () => {
  it('returns the caller own tickets for a booking reference', async () => {
    seedTicket({ id: 'tk1' });
    seedTicket({ id: 'tk2', seatLabel: '1B' });
    const out = await ticketing.retrieveTickets(env.deps, customer(), {
      bookingReference: 'BK0001',
    });
    expect(out.tickets).toHaveLength(2);
  });

  it('returns nothing to a customer who does not own the tickets', async () => {
    seedTicket();
    await expect(
      ticketing.retrieveTickets(env.deps, otherCustomer(), { bookingReference: 'BK0001' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ticketing-reprintTicket', () => {
  it('increments the reprint count and audits', async () => {
    seedTicket();
    const out = await ticketing.reprintTicket(env.deps, agent(), {
      ticketId: 'tk1',
      reason: 'Passenger lost the printout',
    });
    expect(out.ticketId).toBe('tk1');
    expect(env.store.peek<TicketDoc>(Collections.TICKETS, 'tk1')).toMatchObject({
      reprintCount: 1,
    });
    expect(env.store.audits().map((a) => a.action)).toContain('ticketing.reprintTicket');
  });

  it('refuses to reprint a cancelled ticket', async () => {
    seedTicket({ status: TicketStatus.CANCELLED });
    await expect(
      ticketing.reprintTicket(env.deps, agent(), { ticketId: 'tk1', reason: 'Retry' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('refuses another operator', async () => {
    seedTicket();
    await expect(
      ticketing.reprintTicket(env.deps, otherAgent(), { ticketId: 'tk1', reason: 'Retry' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ticketing-getTicketPdf', () => {
  it('renders a PDF, stores it and returns a signed URL', async () => {
    seedTicket();
    const writes: { path: string; bytes: Uint8Array; contentType: string }[] = [];
    const deps = {
      ...env.deps,
      storage: {
        async putObject(path: string, bytes: Uint8Array, contentType: string) {
          writes.push({ path, bytes, contentType });
        },
        async signedUrl(path: string) {
          return `https://storage.test/${path}?sig=1`;
        },
      },
    };
    const out = await ticketing.getTicketPdf(deps, customer(), { ticketId: 'tk1' });
    expect(out.url).toBe('https://storage.test/tickets/op1/tk1.pdf?sig=1');
    expect(Date.parse(out.expiresAt)).toBeGreaterThan(env.deps.clock.now().getTime());
    expect(writes).toHaveLength(1);
    expect(writes[0]?.contentType).toBe('application/pdf');
    const bytes = writes[0]?.bytes ?? new Uint8Array();
    expect(String.fromCharCode(...bytes.subarray(0, 5))).toBe('%PDF-');
  });

  it('fails closed when no storage port is configured', async () => {
    seedTicket();
    await expect(
      ticketing.getTicketPdf(env.deps, customer(), { ticketId: 'tk1' }),
    ).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });

  it('still hides another customer ticket', async () => {
    seedTicket();
    await expect(
      ticketing.getTicketPdf(env.deps, otherCustomer(), { ticketId: 'tk1' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
