/**
 * Ticketing module service (Week 3): ticket reads, PDF links and reprints.
 *
 * Ticket *issuance* happens inside the payment confirmation transaction (payments module) so a
 * ticket can never exist without a verified payment or an authorised counter cash sale. This
 * module owns the ticket shape, the QR token and the read/print surface.
 */
import type {
  getTicketPdfInput,
  getTicketInput,
  reprintTicketInput,
  retrieveTicketsInput,
} from '@bus-it/shared';
import {
  AppErrorCode,
  Collections,
  Permission,
  renderPdf,
  TicketStatus,
  type PdfTextLine,
  type BookingDoc,
  type TicketDoc,
  type TripDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { assertCanAccessTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { audit, notFound, nowOf, type Deps, type ServiceCtx } from '../../lib/service-kit.js';
import { currentKeyId, signTicketToken } from '../../lib/qr.js';
import type { Instant } from '../../lib/store.js';

type GetTicketInput = z.infer<typeof getTicketInput>;
type RetrieveTicketsInput = z.infer<typeof retrieveTicketsInput>;
type GetTicketPdfInput = z.infer<typeof getTicketPdfInput>;
type ReprintTicketInput = z.infer<typeof reprintTicketInput>;

export interface TicketView {
  ticketId: string;
  ticketNumber: string;
  bookingReference: string;
  operatorName: string;
  passengerName: string;
  fromCityName: string;
  toCityName: string;
  boardingStationName: string;
  departureAt: string;
  seatLabel: string;
  busRegistration: string | null;
  amountPaidMinor: number;
  currency: 'ZMW';
  status: TicketDoc['status'];
  qrToken: string;
}

/** Accepts a Firestore Timestamp, a Date or epoch millis (the memory store keeps Dates). */
export const toIso = (i: unknown): string => {
  if (i && typeof (i as { toMillis?: unknown }).toMillis === 'function') {
    return new Date((i as { toMillis(): number }).toMillis()).toISOString();
  }
  if (i instanceof Date) return i.toISOString();
  if (typeof i === 'number') return new Date(i).toISOString();
  if (typeof i === 'string') return new Date(i).toISOString();
  throw new AppError(AppErrorCode.INTERNAL, 'Unsupported timestamp value');
};

export const ticketViewOf = (t: TicketDoc): TicketView => ({
  ticketId: t.id,
  ticketNumber: t.ticketNumber,
  bookingReference: t.bookingReference,
  operatorName: t.operatorName,
  passengerName: t.passengerName,
  fromCityName: t.fromCityName,
  toCityName: t.toCityName,
  boardingStationName: t.boardingStationName,
  departureAt: toIso(t.departureAt),
  seatLabel: t.seatLabel,
  busRegistration: t.busRegistration,
  amountPaidMinor: t.amountPaidMinor,
  currency: 'ZMW',
  status: t.status,
  qrToken: t.qrToken,
});

/**
 * Builds a ticket document. Pure: the caller supplies the clock instant and ids, so the same
 * function is used by the payment confirmation transaction and by tests.
 */
export interface BuildTicketInput {
  id: string;
  ticketNumber: string;
  booking: BookingDoc;
  trip: TripDoc;
  passengerName: string;
  seatLabel: string;
  amountPaidMinor: number;
  issuedAt: Instant;
  actorUid: string;
}

export function buildTicket(input: BuildTicketInput): TicketDoc {
  const { booking, trip } = input;
  const boarding = trip.stops.find((s) => s.stopId === booking.boardingStopId);
  const alighting = trip.stops.find((s) => s.stopId === booking.alightingStopId);
  if (!boarding || !alighting) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Booking stops are not on this trip');
  }
  const qrToken = signTicketToken({
    t: input.id,
    r: booking.tripId,
    i: Math.floor(input.issuedAt.toMillis() / 1000),
  });
  return {
    id: input.id,
    ticketNumber: input.ticketNumber,
    bookingId: booking.id,
    bookingReference: booking.bookingReference,
    operatorName: trip.operatorName,
    tripId: booking.tripId,
    customerUid: booking.customerUid,
    contactPhoneE164: booking.contact.phoneE164,
    passengerName: input.passengerName,
    seatLabel: input.seatLabel,
    fromCityName: boarding.cityName,
    toCityName: alighting.cityName,
    boardingStopId: booking.boardingStopId,
    boardingStationName: boarding.stationName,
    alightingStopId: booking.alightingStopId,
    departureAt: boarding.scheduledDepartureAt,
    busRegistration: trip.busRegistration,
    amountPaidMinor: input.amountPaidMinor,
    currency: 'ZMW',
    status: TicketStatus.ISSUED,
    qrToken,
    qrKid: currentKeyId(),
    boardedAt: null,
    boardingEventId: null,
    reprintCount: 0,
    lastPrintedAt: null,
    schemaVersion: 1,
    operatorId: booking.operatorId,
    createdAt: input.issuedAt,
    createdBy: input.actorUid,
    updatedAt: input.issuedAt,
    updatedBy: input.actorUid,
  };
}

/** A ticket is readable by its owner, by staff of its operator, and by platform roles. */
function assertCanReadTicket(ctx: ServiceCtx, ticket: TicketDoc): void {
  if (ticket.customerUid && ticket.customerUid === ctx.actor.uid) return;
  if (ctx.actor.isPlatform) return;
  if (ctx.actor.operatorId === ticket.operatorId) return;
  throw notFound('Ticket');
}

export async function getTicket(
  deps: Deps,
  ctx: ServiceCtx,
  input: GetTicketInput,
): Promise<TicketView> {
  const ticket = await deps.store.get<TicketDoc>(Collections.TICKETS, input.ticketId);
  if (!ticket) throw notFound('Ticket');
  assertCanReadTicket(ctx, ticket);
  return ticketViewOf(ticket);
}

export async function retrieveTickets(
  deps: Deps,
  ctx: ServiceCtx,
  input: RetrieveTicketsInput,
): Promise<{ tickets: TicketView[] }> {
  const rows = await deps.store.query<TicketDoc>(
    Collections.TICKETS,
    [{ field: 'bookingReference', op: '==', value: input.bookingReference }],
    20,
  );
  // A reference is guessable, so require ownership or staff scope before returning anything.
  const visible = rows.filter((t) => {
    try {
      assertCanReadTicket(ctx, t);
      return true;
    } catch {
      return false;
    }
  });
  if (visible.length === 0) throw notFound('Booking');
  return { tickets: visible.map(ticketViewOf) };
}

/**
 * Returns a short-lived signed URL for the ticket PDF.
 *
 * The PDF renderer is not implemented yet, so this returns a Storage path-based signed URL only
 * when a rendered object exists; otherwise it fails closed with NOT_IMPLEMENTED rather than
 * handing back a URL that would 404.
 */
export async function getTicketPdf(
  deps: Deps,
  ctx: ServiceCtx,
  input: GetTicketPdfInput,
): Promise<{ url: string; expiresAt: string }> {
  const ticket = await deps.store.get<TicketDoc>(Collections.TICKETS, input.ticketId);
  if (!ticket) throw notFound('Ticket');
  assertCanReadTicket(ctx, ticket);
  if (!deps.storage) {
    throw new AppError(
      AppErrorCode.NOT_IMPLEMENTED,
      'Object storage is not configured for this deployment',
    );
  }

  const now = nowOf(deps);
  const expiresAtMs = now.toMillis() + 15 * 60_000;
  const path = `tickets/${ticket.operatorId}/${ticket.id}.pdf`;
  await deps.storage.putObject(path, renderTicketPdf(ticket), 'application/pdf');
  const url = await deps.storage.signedUrl(path, expiresAtMs);
  return { url, expiresAt: new Date(expiresAtMs).toISOString() };
}

/** Renders the printable ticket as a single-page A4 PDF (no PII beyond what the ticket holds). */
export function renderTicketPdf(ticket: TicketDoc): Uint8Array {
  const departureMs =
    typeof (ticket.departureAt as { toMillis?: () => number }).toMillis === 'function'
      ? ticket.departureAt.toMillis()
      : new Date(ticket.departureAt as unknown as string).getTime();
  const departure = new Date(departureMs).toISOString().slice(0, 16);
  const lines: PdfTextLine[] = [
    { text: 'Bus-It', x: 40, y: 790, size: 26, bold: true },
    { text: 'Bus ticket', x: 40, y: 768, size: 12, grey: 0.35 },
    { text: ticket.operatorName, x: 40, y: 730, size: 14, bold: true },
    { text: `Ticket ${ticket.ticketNumber}`, x: 40, y: 706, size: 12 },
    { text: `Booking ${ticket.bookingReference}`, x: 40, y: 688, size: 12 },
    { text: `Passenger ${ticket.passengerName}`, x: 40, y: 660, size: 12 },
    { text: `Seat ${ticket.seatLabel}`, x: 40, y: 642, size: 12, bold: true },
    { text: `${ticket.fromCityName} to ${ticket.toCityName}`, x: 40, y: 614, size: 12 },
    { text: `Departs ${departure} (UTC)`, x: 40, y: 596, size: 12 },
    { text: `Boarding at ${ticket.boardingStationName}`, x: 40, y: 578, size: 12 },
    {
      text: `Bus ${ticket.busRegistration ?? 'to be assigned'}`,
      x: 40,
      y: 560,
      size: 12,
    },
    {
      text: `Paid ${(ticket.amountPaidMinor / 100).toFixed(2)} ${ticket.currency}`,
      x: 40,
      y: 532,
      size: 12,
      bold: true,
    },
    { text: `Status ${ticket.status}`, x: 40, y: 514, size: 12 },
    { text: 'Show this ticket and your ID at boarding.', x: 40, y: 470, size: 10, grey: 0.35 },
  ];
  return renderPdf({
    rects: [{ x: 40, y: 745, width: 515, height: 2, grey: 0.2 }],
    lines,
  });
}

export async function reprintTicket(
  deps: Deps,
  ctx: ServiceCtx,
  input: ReprintTicketInput,
): Promise<TicketView> {
  const now = nowOf(deps);
  return deps.store.runTransaction(async (tx) => {
    const ticket = await tx.get<TicketDoc>(Collections.TICKETS, input.ticketId);
    if (!ticket) throw notFound('Ticket');
    assertCanAccessTenant(ctx.actor, ticket.operatorId);
    if (!ctx.actor.permissions.has(Permission.TICKET_REPRINT)) {
      throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Not permitted to reprint tickets');
    }
    if (ticket.status === TicketStatus.CANCELLED || ticket.status === TicketStatus.REFUNDED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Cannot reprint a ${ticket.status} ticket`,
      );
    }
    const updated: TicketDoc = {
      ...ticket,
      reprintCount: ticket.reprintCount + 1,
      lastPrintedAt: now,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    };
    tx.set(Collections.TICKETS, ticket.id, updated as unknown as Record<string, unknown>);
    audit(tx, ctx, {
      action: 'ticketing.reprintTicket',
      resourceType: 'ticket',
      resourceId: ticket.id,
      operatorId: ticket.operatorId,
      reason: input.reason,
      after: { reprintCount: updated.reprintCount },
    });
    return ticketViewOf(updated);
  });
}
