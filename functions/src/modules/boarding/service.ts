/**
 * Boarding module service (Week 3, docs/adr/0017).
 *
 * Scan pipeline: verify the QR signature → load the ticket → check trip, status and boarding
 * stop → mark BOARDED and append an immutable boarding event, all in one transaction.
 *
 * Exactly-once: the ticket status transition is the guard. Two concurrent scans of the same
 * ticket serialise on the ticket document, so the second sees BOARDED and returns
 * ALREADY_BOARDED instead of boarding twice.
 *
 * Offline sync is idempotent per (deviceId, deviceSeq): a replayed event is counted as a
 * duplicate and never re-applied.
 */
import type {
  designateOfflineDeviceInput,
  downloadOfflineManifestInput,
  getManifestInput,
  manualBoardInput,
  syncOfflineEventsInput,
  validateScanInput,
} from '@bus-it/shared';
import {
  AppErrorCode,
  BOARDING_TRANSITIONS,
  BoardingReason,
  BoardingResult,
  Collections,
  Permission,
  ScanMode,
  TicketStatus,
  assertTransition,
  type BoardingEventDoc,
  type TicketDoc,
  type TripDoc,
} from '@bus-it/shared';
import type { z } from 'zod';
import { assertCanAccessTenant, requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { audit, notFound, nowOf, type Deps, type ServiceCtx } from '../../lib/service-kit.js';
import { tripBoardingEventsPath } from '../../lib/paths.js';
import { publicKeys, signManifest, verifyToken } from '../../lib/qr.js';
import { instant, type Instant, type Tx } from '../../lib/store.js';
import { toIso } from '../ticketing/service.js';

type ValidateScanInput = z.infer<typeof validateScanInput>;
type ManualBoardInput = z.infer<typeof manualBoardInput>;
type GetManifestInput = z.infer<typeof getManifestInput>;
type DesignateOfflineDeviceInput = z.infer<typeof designateOfflineDeviceInput>;
type DownloadOfflineManifestInput = z.infer<typeof downloadOfflineManifestInput>;
type SyncOfflineEventsInput = z.infer<typeof syncOfflineEventsInput>;

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

export interface ScanOutcome {
  result: BoardingEventDoc['result'];
  reason: BoardingEventDoc['reason'];
  ticketId: string | null;
  seatLabel: string | null;
  passengerDisplayName: string | null;
  boardedAt: string | null;
  boardingEventId: string | null;
}

/** First name plus last initial only: boarding screens are visible to other passengers. */
export function displayNameOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!;
  const last = parts[parts.length - 1]!;
  return `${parts[0]} ${last.charAt(0).toUpperCase()}.`;
}

const empty = (
  result: BoardingEventDoc['result'],
  reason: BoardingEventDoc['reason'],
  ticket: TicketDoc | null = null,
): ScanOutcome => ({
  result,
  reason,
  ticketId: ticket?.id ?? null,
  seatLabel: ticket?.seatLabel ?? null,
  passengerDisplayName: ticket ? displayNameOf(ticket.passengerName) : null,
  boardedAt: null,
  boardingEventId: null,
});

/** Appends the immutable scan record. Every scan is logged, including rejections. */
function writeEvent(
  tx: Tx,
  deps: Deps,
  input: {
    tripId: string;
    operatorId: string;
    ticketId: string | null;
    result: BoardingEventDoc['result'];
    reason: BoardingEventDoc['reason'];
    mode: BoardingEventDoc['mode'];
    scannedByUid: string;
    deviceId: string;
    stopId: string | null;
    scannedAt: Instant;
    receivedAt: Instant;
    deviceSeq: number | null;
    note: string | null;
  },
): string {
  const id = deps.newId();
  const doc: BoardingEventDoc = {
    id,
    tripId: input.tripId,
    ticketId: input.ticketId,
    result: input.result,
    reason: input.reason,
    mode: input.mode,
    scannedByUid: input.scannedByUid,
    deviceId: input.deviceId,
    stopId: input.stopId,
    scannedAt: input.scannedAt,
    receivedAt: input.receivedAt,
    deviceSeq: input.deviceSeq,
    syncConflict: false,
    conflictReason: null,
    note: input.note,
    operatorId: input.operatorId,
  };
  tx.create(tripBoardingEventsPath(input.tripId), id, asDoc(doc));
  return id;
}

export async function validateScan(
  deps: Deps,
  ctx: ServiceCtx,
  input: ValidateScanInput,
): Promise<ScanOutcome> {
  const now = nowOf(deps);
  const scannedAt = instant(new Date(input.scannedAt));

  const verified = verifyToken(input.qrToken);
  if (!verified.valid) {
    const reason =
      verified.reason === 'UNKNOWN_KEY'
        ? BoardingReason.UNKNOWN_KEY
        : verified.reason === 'BAD_SIGNATURE'
          ? BoardingReason.SIGNATURE_INVALID
          : BoardingReason.SIGNATURE_INVALID;
    const trip = await deps.store.get<TripDoc>(Collections.TRIPS, input.tripId);
    if (!trip) throw notFound('Trip');
    assertCanAccessTenant(ctx.actor, trip.operatorId);
    const boardingEventId = await deps.store.runTransaction(async (tx) =>
      writeEvent(tx, deps, {
        tripId: input.tripId,
        operatorId: trip.operatorId,
        ticketId: null,
        result: BoardingResult.RED,
        reason,
        mode: ScanMode.ONLINE,
        scannedByUid: ctx.actor.uid,
        deviceId: input.deviceId,
        stopId: input.stopId,
        scannedAt,
        receivedAt: now,
        deviceSeq: null,
        note: null,
      }),
    );
    return { ...empty(BoardingResult.RED, reason), boardingEventId };
  }

  const ticketId = typeof verified.payload?.t === 'string' ? verified.payload.t : null;
  if (!ticketId) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Token carries no ticket id');
  }

  return deps.store.runTransaction(async (tx) => {
    const trip = await tx.get<TripDoc>(Collections.TRIPS, input.tripId);
    if (!trip) throw notFound('Trip');
    assertCanAccessTenant(ctx.actor, trip.operatorId);

    const ticket = await tx.get<TicketDoc>(Collections.TICKETS, ticketId);
    if (!ticket) {
      const boardingEventId = writeEvent(tx, deps, {
        tripId: input.tripId,
        operatorId: trip.operatorId,
        ticketId: null,
        result: BoardingResult.RED,
        reason: BoardingReason.TICKET_NOT_FOUND,
        mode: ScanMode.ONLINE,
        scannedByUid: ctx.actor.uid,
        deviceId: input.deviceId,
        stopId: input.stopId,
        scannedAt,
        receivedAt: now,
        deviceSeq: null,
        note: null,
      });
      return { ...empty(BoardingResult.RED, BoardingReason.TICKET_NOT_FOUND), boardingEventId };
    }

    const reject = (
      reason: BoardingEventDoc['reason'],
      result: BoardingEventDoc['result'] = BoardingResult.RED,
    ): ScanOutcome => {
      const boardingEventId = writeEvent(tx, deps, {
        tripId: input.tripId,
        operatorId: trip.operatorId,
        ticketId: ticket.id,
        result,
        reason,
        mode: ScanMode.ONLINE,
        scannedByUid: ctx.actor.uid,
        deviceId: input.deviceId,
        stopId: input.stopId,
        scannedAt,
        receivedAt: now,
        deviceSeq: null,
        note: null,
      });
      return { ...empty(result, reason, ticket), boardingEventId };
    };

    if (ticket.tripId !== input.tripId) return reject(BoardingReason.WRONG_TRIP);
    if (ticket.status === TicketStatus.BOARDED || ticket.status === TicketStatus.USED) {
      return reject(BoardingReason.ALREADY_BOARDED);
    }
    if (ticket.status === TicketStatus.CANCELLED) return reject(BoardingReason.TICKET_CANCELLED);
    if (ticket.status === TicketStatus.REFUNDED) return reject(BoardingReason.TICKET_REFUNDED);
    if (ticket.status === TicketStatus.EXPIRED) return reject(BoardingReason.TICKET_EXPIRED);
    if (ticket.status !== TicketStatus.ISSUED) {
      return reject(BoardingReason.PAYMENT_NOT_CONFIRMED);
    }

    // Amber: valid ticket, but the passenger is boarding at a different stop than booked.
    const stopMismatch = Boolean(input.stopId) && input.stopId !== ticket.boardingStopId;
    const result = stopMismatch ? BoardingResult.AMBER : BoardingResult.GREEN;
    const reason = stopMismatch ? BoardingReason.BOARDING_POINT_MISMATCH : BoardingReason.VALID;

    assertTransition('ticket', BOARDING_TRANSITIONS, ticket.status, TicketStatus.BOARDED);
    const boardingEventId = writeEvent(tx, deps, {
      tripId: input.tripId,
      operatorId: trip.operatorId,
      ticketId: ticket.id,
      result,
      reason,
      mode: ScanMode.ONLINE,
      scannedByUid: ctx.actor.uid,
      deviceId: input.deviceId,
      stopId: input.stopId,
      scannedAt,
      receivedAt: now,
      deviceSeq: null,
      note: null,
    });
    tx.set(
      Collections.TICKETS,
      ticket.id,
      asDoc({
        ...ticket,
        status: TicketStatus.BOARDED,
        boardedAt: scannedAt,
        boardingEventId,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
    return {
      result,
      reason,
      ticketId: ticket.id,
      seatLabel: ticket.seatLabel,
      passengerDisplayName: displayNameOf(ticket.passengerName),
      boardedAt: toIso(scannedAt),
      boardingEventId,
    };
  });
}

export async function manualBoard(
  deps: Deps,
  ctx: ServiceCtx,
  input: ManualBoardInput,
): Promise<ScanOutcome> {
  const now = nowOf(deps);
  return deps.store.runTransaction(async (tx) => {
    const trip = await tx.get<TripDoc>(Collections.TRIPS, input.tripId);
    if (!trip) throw notFound('Trip');
    assertCanAccessTenant(ctx.actor, trip.operatorId);
    const ticket = await tx.get<TicketDoc>(Collections.TICKETS, input.ticketId);
    if (!ticket) throw notFound('Ticket');
    if (ticket.tripId !== input.tripId) {
      throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Ticket is for another trip');
    }
    if (ticket.status === TicketStatus.BOARDED || ticket.status === TicketStatus.USED) {
      throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, 'Ticket is already boarded');
    }
    if (ticket.status !== TicketStatus.ISSUED) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Cannot board a ${ticket.status} ticket`,
      );
    }
    assertTransition('ticket', BOARDING_TRANSITIONS, ticket.status, TicketStatus.BOARDED);
    const boardingEventId = writeEvent(tx, deps, {
      tripId: input.tripId,
      operatorId: trip.operatorId,
      ticketId: ticket.id,
      result: BoardingResult.AMBER,
      reason: BoardingReason.MANUAL_OVERRIDE,
      mode: ScanMode.MANUAL,
      scannedByUid: ctx.actor.uid,
      deviceId: input.deviceId,
      stopId: ticket.boardingStopId,
      scannedAt: now,
      receivedAt: now,
      deviceSeq: null,
      note: input.note,
    });
    tx.set(
      Collections.TICKETS,
      ticket.id,
      asDoc({
        ...ticket,
        status: TicketStatus.BOARDED,
        boardedAt: now,
        boardingEventId,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
    audit(tx, ctx, {
      action: 'boarding.manualBoard',
      resourceType: 'ticket',
      resourceId: ticket.id,
      operatorId: trip.operatorId,
      reason: input.note,
    });
    return {
      result: BoardingResult.AMBER,
      reason: BoardingReason.MANUAL_OVERRIDE,
      ticketId: ticket.id,
      seatLabel: ticket.seatLabel,
      passengerDisplayName: displayNameOf(ticket.passengerName),
      boardedAt: toIso(now),
      boardingEventId,
    };
  });
}

export interface ManifestEntry {
  ticketId: string;
  ticketNumber: string;
  seatLabel: string;
  passengerName: string;
  boardingStopId: string;
  alightingStopId: string;
  status: TicketDoc['status'];
}

export interface Manifest {
  tripId: string;
  entries: ManifestEntry[];
  boardedCount: number;
  totalCount: number;
}

const entryOf = (t: TicketDoc): ManifestEntry => ({
  ticketId: t.id,
  ticketNumber: t.ticketNumber,
  seatLabel: t.seatLabel,
  passengerName: t.passengerName,
  boardingStopId: t.boardingStopId,
  alightingStopId: t.alightingStopId,
  status: t.status,
});

async function loadManifest(deps: Deps, tripId: string): Promise<ManifestEntry[]> {
  const rows = await deps.store.query<TicketDoc>(
    Collections.TICKETS,
    [{ field: 'tripId', op: '==', value: tripId }],
    500,
  );
  return rows
    .filter((t) => t.status !== TicketStatus.CANCELLED && t.status !== TicketStatus.REFUNDED)
    .sort((a, b) => a.seatLabel.localeCompare(b.seatLabel, 'en', { numeric: true }))
    .map(entryOf);
}

export async function getManifest(
  deps: Deps,
  ctx: ServiceCtx,
  input: GetManifestInput,
): Promise<Manifest> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);
  const trip = await deps.store.get<TripDoc>(Collections.TRIPS, input.tripId);
  if (!trip) throw notFound('Trip');
  if (trip.operatorId !== scope.operatorId) throw notFound('Trip');
  const entries = await loadManifest(deps, input.tripId);
  return {
    tripId: input.tripId,
    entries,
    boardedCount: entries.filter(
      (e) => e.status === TicketStatus.BOARDED || e.status === TicketStatus.USED,
    ).length,
    totalCount: entries.length,
  };
}

export async function designateOfflineDevice(
  deps: Deps,
  ctx: ServiceCtx,
  input: DesignateOfflineDeviceInput,
): Promise<{ ok: true }> {
  const now = nowOf(deps);
  return deps.store.runTransaction(async (tx) => {
    const trip = await tx.get<TripDoc>(Collections.TRIPS, input.tripId);
    if (!trip) throw notFound('Trip');
    assertCanAccessTenant(ctx.actor, trip.operatorId);
    if (!ctx.actor.permissions.has(Permission.BOARDING_OVERRIDE)) {
      throw new AppError(
        AppErrorCode.PERMISSION_DENIED,
        'Not permitted to designate an offline device',
      );
    }
    const existing = trip.offlineScanner;
    if (existing && existing.deviceId !== input.deviceId && !input.replaceExisting) {
      throw new AppError(
        AppErrorCode.ALREADY_EXISTS,
        'Another device is already designated for this trip',
        { deviceId: existing.deviceId },
      );
    }
    const manifestVersion = (existing?.manifestVersion ?? 0) + 1;
    tx.set(
      Collections.TRIPS,
      trip.id,
      asDoc({
        ...trip,
        offlineScanner: {
          deviceId: input.deviceId,
          uid: ctx.actor.uid,
          designatedAt: now,
          manifestVersion,
          manifestIssuedAt: existing?.manifestIssuedAt ?? null,
        },
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
    audit(tx, ctx, {
      action: 'boarding.designateOfflineDevice',
      resourceType: 'trip',
      resourceId: trip.id,
      operatorId: trip.operatorId,
      after: { deviceId: input.deviceId, manifestVersion },
    });
    return { ok: true };
  });
}

export async function downloadOfflineManifest(
  deps: Deps,
  ctx: ServiceCtx,
  input: DownloadOfflineManifestInput,
): Promise<{
  tripId: string;
  manifestVersion: number;
  issuedAt: string;
  validUntil: string;
  entries: ManifestEntry[];
  manifestSignature: string;
  publicKeys: { kid: string; publicKey: string }[];
}> {
  const now = nowOf(deps);
  const trip = await deps.store.get<TripDoc>(Collections.TRIPS, input.tripId);
  if (!trip) throw notFound('Trip');
  assertCanAccessTenant(ctx.actor, trip.operatorId);
  const scanner = trip.offlineScanner;
  if (!scanner || scanner.deviceId !== input.deviceId) {
    throw new AppError(
      AppErrorCode.PERMISSION_DENIED,
      'This device is not designated for offline boarding on this trip',
    );
  }
  const entries = await loadManifest(deps, input.tripId);
  const manifestVersion = scanner.manifestVersion;
  const canonical = JSON.stringify({
    tripId: input.tripId,
    manifestVersion,
    entries: entries.map((e) => [e.ticketId, e.seatLabel, e.status]),
  });
  const manifestSignature = signManifest(canonical);
  const validUntil = instant(new Date(now.toMillis() + 24 * 60 * 60 * 1000));
  await deps.store.runTransaction(async (tx) => {
    const current = await tx.get<TripDoc>(Collections.TRIPS, trip.id);
    if (!current?.offlineScanner) return;
    tx.set(
      Collections.TRIPS,
      trip.id,
      asDoc({
        ...current,
        offlineScanner: { ...current.offlineScanner, manifestIssuedAt: now },
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      }),
    );
  });
  return {
    tripId: input.tripId,
    manifestVersion,
    issuedAt: toIso(now),
    validUntil: toIso(validUntil),
    entries,
    manifestSignature,
    publicKeys: publicKeys(),
  };
}

export async function syncOfflineEvents(
  deps: Deps,
  ctx: ServiceCtx,
  input: SyncOfflineEventsInput,
): Promise<{
  accepted: number;
  duplicates: number;
  conflicts: { deviceSeq: number; ticketId: string | null; reason: string }[];
}> {
  const now = nowOf(deps);
  const trip = await deps.store.get<TripDoc>(Collections.TRIPS, input.tripId);
  if (!trip) throw notFound('Trip');
  assertCanAccessTenant(ctx.actor, trip.operatorId);
  const scanner = trip.offlineScanner;
  if (!scanner || scanner.deviceId !== input.deviceId) {
    throw new AppError(
      AppErrorCode.PERMISSION_DENIED,
      'This device is not designated for offline boarding on this trip',
    );
  }

  let accepted = 0;
  let duplicates = 0;
  const conflicts: { deviceSeq: number; ticketId: string | null; reason: string }[] = [];

  for (const event of input.events) {
    const outcome = await deps.store.runTransaction(async (tx) => {
      // Idempotency: one event per (deviceId, deviceSeq).
      const existing = await tx.query<BoardingEventDoc>(
        tripBoardingEventsPath(input.tripId),
        [
          { field: 'deviceId', op: '==', value: input.deviceId },
          { field: 'deviceSeq', op: '==', value: event.deviceSeq },
        ],
        1,
      );
      if (existing.length > 0) return 'DUPLICATE' as const;

      const ticket = event.ticketId
        ? await tx.get<TicketDoc>(Collections.TICKETS, event.ticketId)
        : null;
      const scannedAt = instant(new Date(event.scannedAt));

      if (event.result === BoardingResult.GREEN || event.result === BoardingResult.AMBER) {
        if (!ticket) {
          writeEvent(tx, deps, {
            tripId: input.tripId,
            operatorId: trip.operatorId,
            ticketId: null,
            result: BoardingResult.RED,
            reason: BoardingReason.TICKET_NOT_FOUND,
            mode: ScanMode.OFFLINE,
            scannedByUid: ctx.actor.uid,
            deviceId: input.deviceId,
            stopId: event.stopId,
            scannedAt,
            receivedAt: now,
            deviceSeq: event.deviceSeq,
            note: event.note,
          });
          return 'CONFLICT' as const;
        }
        if (ticket.status === TicketStatus.BOARDED || ticket.status === TicketStatus.USED) {
          // Boarded online meanwhile: keep the record, flag the conflict, do not re-board.
          const id = writeEvent(tx, deps, {
            tripId: input.tripId,
            operatorId: trip.operatorId,
            ticketId: ticket.id,
            result: BoardingResult.RED,
            reason: BoardingReason.ALREADY_BOARDED,
            mode: ScanMode.OFFLINE,
            scannedByUid: ctx.actor.uid,
            deviceId: input.deviceId,
            stopId: event.stopId,
            scannedAt,
            receivedAt: now,
            deviceSeq: event.deviceSeq,
            note: event.note,
          });
          tx.update(tripBoardingEventsPath(input.tripId), id, {
            syncConflict: true,
            conflictReason: 'Boarded online before sync',
          });
          return 'CONFLICT' as const;
        }
        if (ticket.status !== TicketStatus.ISSUED) {
          writeEvent(tx, deps, {
            tripId: input.tripId,
            operatorId: trip.operatorId,
            ticketId: ticket.id,
            result: BoardingResult.RED,
            reason:
              ticket.status === TicketStatus.CANCELLED
                ? BoardingReason.TICKET_CANCELLED
                : ticket.status === TicketStatus.REFUNDED
                  ? BoardingReason.TICKET_REFUNDED
                  : BoardingReason.TICKET_EXPIRED,
            mode: ScanMode.OFFLINE,
            scannedByUid: ctx.actor.uid,
            deviceId: input.deviceId,
            stopId: event.stopId,
            scannedAt,
            receivedAt: now,
            deviceSeq: event.deviceSeq,
            note: event.note,
          });
          return 'CONFLICT' as const;
        }
        assertTransition('ticket', BOARDING_TRANSITIONS, ticket.status, TicketStatus.BOARDED);
        const id = writeEvent(tx, deps, {
          tripId: input.tripId,
          operatorId: trip.operatorId,
          ticketId: ticket.id,
          result: event.result,
          reason: event.reason,
          mode: ScanMode.OFFLINE,
          scannedByUid: ctx.actor.uid,
          deviceId: input.deviceId,
          stopId: event.stopId,
          scannedAt,
          receivedAt: now,
          deviceSeq: event.deviceSeq,
          note: event.note,
        });
        tx.set(
          Collections.TICKETS,
          ticket.id,
          asDoc({
            ...ticket,
            status: TicketStatus.BOARDED,
            boardedAt: scannedAt,
            boardingEventId: id,
            updatedAt: now,
            updatedBy: ctx.actor.uid,
          }),
        );
        return 'ACCEPTED' as const;
      }

      // A rejection recorded offline is stored as-is; it changes no ticket state.
      writeEvent(tx, deps, {
        tripId: input.tripId,
        operatorId: trip.operatorId,
        ticketId: ticket?.id ?? null,
        result: event.result,
        reason: event.reason,
        mode: ScanMode.OFFLINE,
        scannedByUid: ctx.actor.uid,
        deviceId: input.deviceId,
        stopId: event.stopId,
        scannedAt,
        receivedAt: now,
        deviceSeq: event.deviceSeq,
        note: event.note,
      });
      return 'ACCEPTED' as const;
    });

    if (outcome === 'ACCEPTED') accepted += 1;
    else if (outcome === 'DUPLICATE') duplicates += 1;
    else
      conflicts.push({ deviceSeq: event.deviceSeq, ticketId: event.ticketId, reason: 'CONFLICT' });
  }

  return { accepted, duplicates, conflicts };
}
