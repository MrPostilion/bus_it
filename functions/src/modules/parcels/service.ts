/**
 * Parcels module service (Week 5): registration, scan-driven state machine, trip manifest,
 * public tracking, OTP collection and cancellation.
 *
 * Rules enforced here: tenant from AuthContext only; every status change goes through
 * `canParcelTransition`; the timeline (`parcels/{id}/parcelEvents`) is append-only; the tracking
 * number is unique via `uniqueKeys`; collection needs a valid, unexpired, unlocked OTP and writes
 * `parcelCollections/{parcelId}` with `create()`, so a duplicate collection is impossible.
 */
import type { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  addMinor,
  AppErrorCode,
  CashierShiftStatus,
  Collections,
  lusakaDateKey,
  PARCEL_ACTIONS_REQUIRING_TRIP,
  PARCEL_OTP_LENGTH,
  PARCEL_OTP_MAX_ATTEMPTS,
  PARCEL_OTP_TTL_HOURS,
  PARCEL_SCAN_ACTION_TARGET,
  PARCEL_STATUSES_WITH_LIVE_LOCATION,
  ParcelPaymentStatus,
  ParcelScanAction,
  ParcelStatus,
  PaymentMethod,
  PaymentProviderId,
  PaymentPurpose,
  PaymentStatus,
  Permission,
  QR_PARCEL_PREFIX,
  SalesChannel,
  UniqueKeyKind,
  canParcelTransition,
  normaliseUniqueValue,
  type CashierShiftDoc,
  type PaymentDoc,
  type ParcelCollectionDoc,
  type ParcelDoc,
  type ParcelEventDoc,
  type ParcelOtpDoc,
  type StationDoc,
  type TripDoc,
} from '@bus-it/shared';
import type {
  cancelParcelInput,
  collectParcelInput,
  parcelManifestInput,
  registerParcelInput,
  resendCollectionOtpInput,
  scanParcelInput,
  trackParcelInput,
  assignParcelToTripInput,
} from '@bus-it/shared';
import { requireTenant } from '../../lib/auth-context.js';
import { AppError } from '../../lib/errors.js';
import { newPaymentReference, newTrackingNumber, randomCode } from '../../lib/ids.js';
import { writeGrossReceipt, writeSaleSplit } from '../../lib/ledger.js';
import { PARCEL_MIN_CHARGE_MINOR } from '../payments/policy.js';
import { resolveCommissionRule } from '../payments/service.js';
import { parcelEventsPath } from '../../lib/paths.js';
import { signToken } from '../../lib/qr.js';
import {
  assertOperatorActive,
  assertUniquesFree,
  audit,
  createUniques,
  getTenantDoc,
  loadOperator,
  notFound,
  nowOf,
  uniqueScope,
  type Deps,
  type ServiceCtx,
  type UniqueSpec,
} from '../../lib/service-kit.js';
import { geoValue, instant, type Instant } from '../../lib/store.js';

export type RegisterParcelInput = z.infer<typeof registerParcelInput>;
export type ScanParcelInput = z.infer<typeof scanParcelInput>;
export type AssignParcelToTripInput = z.infer<typeof assignParcelToTripInput>;
export type ParcelManifestInput = z.infer<typeof parcelManifestInput>;
export type TrackParcelInput = z.infer<typeof trackParcelInput>;
export type CollectParcelInput = z.infer<typeof collectParcelInput>;
export type ResendCollectionOtpInput = z.infer<typeof resendCollectionOtpInput>;
export type CancelParcelInput = z.infer<typeof cancelParcelInput>;

/** OTP is deleted 7 days after it expires (docs/DATABASE_SCHEMA.md retention). */
export const OTP_TTL_GRACE_DAYS = 7;

const asDoc = (d: unknown): Record<string, unknown> => d as Record<string, unknown>;

/** Stations are tenant-owned but `operatorId` is nullable (platform stations), so load directly. */
async function loadStation(
  tx: Parameters<Parameters<Deps['store']['runTransaction']>[0]>[0],
  stationId: string,
  operatorId: string,
  label: string,
): Promise<StationDoc> {
  const station = await tx.get<StationDoc>(Collections.STATIONS, stationId);
  if (!station || station.operatorId !== operatorId) throw notFound(label);
  return station;
}

const maskPhone = (phone: string): string => `***${phone.slice(-4)}`;

/**
 * OTP digest. Production wraps this with an HMAC pepper from Secret Manager; the stored value is
 * never the OTP itself. Exported so tests can seed a matching record.
 */
export function otpHashOf(parcelId: string, otp: string): string {
  return createHash('sha256').update(`${parcelId}:${otp}`, 'utf8').digest('hex');
}

function appendEvent(
  tx: Parameters<Parameters<Deps['store']['runTransaction']>[0]>[0],
  parcel: ParcelDoc,
  ctx: ServiceCtx,
  now: Instant,
  event: Omit<ParcelEventDoc, 'parcelId' | 'operatorId' | 'employeeUid' | 'at'>,
): string {
  const id = `${now.toMillis()}_${randomCode(6)}`;
  const doc: ParcelEventDoc = {
    parcelId: parcel.id,
    operatorId: parcel.operatorId,
    employeeUid: ctx.actor.uid,
    at: now,
    ...event,
  };
  tx.set(parcelEventsPath(parcel.id), id, asDoc(doc));
  return id;
}

/**
 * Registers a parcel and issues its tracking number and signed label token.
 *
 * CASH (H8): needs the agent's OPEN cashier shift; writes a SUCCESSFUL CASH_COUNTER payment,
 * GROSS_RECEIPT / PLATFORM_COMMISSION / OPERATOR_NET ledger entries (parcel commission terms of
 * the rule in force) and adds the charge to the shift's `cashSalesMinor`, all in this
 * transaction. MOBILE_MONEY registers the parcel UNPAID; payments-initiatePayment collects it.
 * The agent-entered charge must be at least PARCEL_MIN_CHARGE_MINOR (policy Q7).
 */
export async function registerParcel(
  deps: Deps,
  ctx: ServiceCtx,
  input: RegisterParcelInput,
): Promise<{
  parcelId: string;
  trackingNumber: string;
  status: ParcelStatus;
  labelToken: string;
  paymentId: string | null;
}> {
  const scope = requireTenant(ctx.actor);
  if (input.chargeMinor < PARCEL_MIN_CHARGE_MINOR) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'A parcel charge is required', undefined, {
      chargeMinor: [`Must be at least ${PARCEL_MIN_CHARGE_MINOR} ngwee`],
    });
  }
  const isCash = input.paymentMethod === 'CASH';

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      const operator = await loadOperator(tx, scope.operatorId);
      assertOperatorActive(operator);

      const shift = isCash
        ? ((
            await tx.query<CashierShiftDoc>(Collections.CASHIER_SHIFTS, [
              { field: 'agentUid', op: '==', value: ctx.actor.uid },
              { field: 'status', op: '==', value: CashierShiftStatus.OPEN },
            ])
          ).find((x) => x.operatorId === scope.operatorId) ?? null)
        : null;
      if (isCash && !shift) {
        throw new AppError(
          AppErrorCode.SHIFT_NOT_OPEN,
          'Open a cashier shift before taking cash for parcels',
        );
      }
      const rule = isCash ? await resolveCommissionRule(tx, operator, now) : null;

      const origin = await loadStation(
        tx,
        input.originStationId,
        scope.operatorId,
        'Origin station',
      );
      const destination = await loadStation(
        tx,
        input.destinationStationId,
        scope.operatorId,
        'Destination station',
      );
      if (origin.id === destination.id) {
        throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Origin and destination must differ');
      }

      if (input.tripId) {
        await getTenantDoc<TripDoc>(tx, Collections.TRIPS, input.tripId, scope.operatorId, 'Trip');
      }

      const trackingNumber = newTrackingNumber();
      const parcelId = deps.newId();
      const paymentId = isCash ? deps.newId() : null;
      const spec: UniqueSpec = {
        kind: UniqueKeyKind.PARCEL_TRACKING_NUMBER,
        scope: uniqueScope(scope.operatorId),
        value: normaliseUniqueValue(trackingNumber),
        ownerCollection: Collections.PARCELS,
        ownerId: parcelId,
        operatorId: scope.operatorId,
        conflict: AppErrorCode.ALREADY_EXISTS,
        label: 'Tracking number',
      };
      await assertUniquesFree(tx, [spec]);

      const labelToken = signToken(QR_PARCEL_PREFIX, {
        p: parcelId,
        t: trackingNumber,
        o: scope.operatorId,
      });

      const doc: ParcelDoc = {
        id: parcelId,
        operatorId: scope.operatorId,
        schemaVersion: 1,
        trackingNumber,
        sender: input.sender,
        recipient: input.recipient,
        originStationId: origin.id,
        destinationStationId: destination.id,
        originCityId: origin.cityId,
        destinationCityId: destination.cityId,
        description: input.description,
        weightGrams: input.weightGrams,
        dimensionsCm: input.dimensionsCm,
        declaredValueMinor: input.declaredValueMinor,
        chargeMinor: input.chargeMinor,
        currency: 'ZMW',
        paymentStatus: isCash ? ParcelPaymentStatus.PAID : ParcelPaymentStatus.UNPAID,
        paymentId,
        tripId: input.tripId,
        status: isCash ? ParcelStatus.ACCEPTED : ParcelStatus.REGISTERED,
        handlingInstructions: input.handlingInstructions,
        photoPath: input.photoPath,
        externalMerchantReference: input.externalMerchantReference,
        labelToken,
        registeredByUid: ctx.actor.uid,
        registeredAtStationId: origin.id,
        cashierShiftId: shift?.id ?? null,
        lastEventAt: now,
        lastStationId: origin.id,
        collectedAt: null,
        createdAt: now,
        createdBy: ctx.actor.uid,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      };

      tx.create(Collections.PARCELS, parcelId, asDoc(doc));
      createUniques(tx, now, [spec]);
      if (shift && paymentId) {
        const payment: PaymentDoc = {
          id: paymentId,
          operatorId: scope.operatorId,
          paymentReference: newPaymentReference(),
          purpose: PaymentPurpose.PARCEL,
          bookingId: null,
          parcelId,
          method: PaymentMethod.CASH,
          provider: PaymentProviderId.CASH_COUNTER,
          channel: SalesChannel.COUNTER,
          amountMinor: input.chargeMinor,
          currency: 'ZMW',
          status: PaymentStatus.SUCCESSFUL,
          payerMsisdn: null,
          initiatedByUid: ctx.actor.uid,
          cashierShiftId: shift.id,
          providerTransactionId: null,
          failureReason: null,
          expiresAt: now,
          confirmedAt: now,
          confirmedVia: 'COUNTER_CASH',
          refundedMinor: 0,
          refundReservedMinor: 0,
          receivedAmountMinor: input.chargeMinor,
          exceptionReason: null,
          exceptionStatus: null,
          chargeRequestedAt: null,
          providerFeeMinor: 0,
          isMock: false,
          schemaVersion: 1,
          createdAt: now,
          createdBy: ctx.actor.uid,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        };
        tx.create(Collections.PAYMENTS, paymentId, asDoc(payment));
        const base = {
          operatorId: scope.operatorId,
          paymentId,
          bookingId: null,
          parcelId,
          commissionRuleId: rule?.id ?? null,
          channel: SalesChannel.COUNTER,
          paymentMethod: PaymentMethod.CASH,
          businessDate: lusakaDateKey(now.toDate()),
          occurredAt: now,
          createdAt: now,
          createdBy: ctx.actor.uid,
          correlationId: ctx.audit.correlationId,
        };
        writeGrossReceipt(tx, deps.newId, base, input.chargeMinor);
        writeSaleSplit(tx, deps.newId, base, {
          bookingFeeMinor: 0,
          commissionBaseMinor: input.chargeMinor,
          rule,
          kind: 'PARCEL',
        });
        tx.update(Collections.CASHIER_SHIFTS, shift.id, {
          cashSalesMinor: addMinor(shift.cashSalesMinor, input.chargeMinor),
          parcelsRegistered: shift.parcelsRegistered + 1,
          updatedAt: now,
          updatedBy: ctx.actor.uid,
        });
      }
      appendEvent(tx, doc, ctx, now, {
        fromStatus: null,
        toStatus: ParcelStatus.ACCEPTED,
        action: 'REGISTER',
        stationId: origin.id,
        location: null,
        tripId: input.tripId,
        deviceId: null,
        notes: null,
      });
      audit(tx, ctx, {
        action: 'parcels.registerParcel',
        resourceType: 'parcel',
        resourceId: parcelId,
        operatorId: scope.operatorId,
        after: { trackingNumber, chargeMinor: input.chargeMinor, status: doc.status },
      });

      return {
        parcelId,
        trackingNumber,
        status: doc.status,
        labelToken,
        paymentId,
      };
    },
    {
      idempotency: {
        uid: ctx.actor.uid,
        scope: 'parcels-registerParcel',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

/** Resolves a parcel by signed label token or tracking number, tenant-scoped. */
async function resolveParcel(
  tx: Parameters<Parameters<Deps['store']['runTransaction']>[0]>[0],
  operatorId: string,
  input: { labelToken?: string | undefined; trackingNumber?: string | undefined },
): Promise<ParcelDoc> {
  if (input.trackingNumber) {
    const rows = await tx.query<ParcelDoc>(Collections.PARCELS, [
      { field: 'operatorId', op: '==', value: operatorId },
      { field: 'trackingNumber', op: '==', value: input.trackingNumber },
    ]);
    const found = rows[0];
    if (!found) throw notFound('Parcel');
    return found;
  }
  const token = input.labelToken as string;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== QR_PARCEL_PREFIX) {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Label token is not a parcel label');
  }
  let payload: { p?: unknown };
  try {
    payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString('utf8')) as {
      p?: unknown;
    };
  } catch {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Label token is malformed');
  }
  if (typeof payload.p !== 'string') {
    throw new AppError(AppErrorCode.VALIDATION_FAILED, 'Label token has no parcel id');
  }
  return getTenantDoc<ParcelDoc>(tx, Collections.PARCELS, payload.p, operatorId, 'Parcel');
}

/** Applies one scan action through `PARCEL_TRANSITIONS`. */
export async function scanParcel(
  deps: Deps,
  ctx: ServiceCtx,
  input: ScanParcelInput,
): Promise<{
  parcelId: string;
  trackingNumber: string;
  fromStatus: ParcelStatus;
  toStatus: ParcelStatus;
  eventId: string;
}> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const parcel = await resolveParcel(tx, scope.operatorId, input);

    const target = PARCEL_SCAN_ACTION_TARGET[input.action];
    if (!canParcelTransition(parcel.status, target)) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Parcel is ${parcel.status}; ${input.action} is not allowed`,
      );
    }
    if (PARCEL_ACTIONS_REQUIRING_TRIP.includes(input.action) && !input.tripId) {
      throw new AppError(AppErrorCode.VALIDATION_FAILED, `${input.action} needs a tripId`);
    }
    if (input.tripId) {
      await getTenantDoc<TripDoc>(tx, Collections.TRIPS, input.tripId, scope.operatorId, 'Trip');
    }

    const eventId = appendEvent(tx, parcel, ctx, now, {
      fromStatus: parcel.status,
      toStatus: target,
      action: input.action,
      stationId: input.stationId,
      location: input.location ? geoValue(input.location) : null,
      tripId: input.tripId,
      deviceId: input.deviceId ?? null,
      notes: input.notes,
    });

    tx.update(Collections.PARCELS, parcel.id, {
      status: target,
      tripId: input.tripId ?? parcel.tripId,
      lastEventAt: now,
      lastStationId: input.stationId ?? parcel.lastStationId,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    audit(tx, ctx, {
      action: 'parcels.scanParcel',
      resourceType: 'parcel',
      resourceId: parcel.id,
      operatorId: scope.operatorId,
      before: { status: parcel.status },
      after: { status: target, scanAction: input.action },
    });

    return {
      parcelId: parcel.id,
      trackingNumber: parcel.trackingNumber,
      fromStatus: parcel.status,
      toStatus: target,
      eventId,
    };
  });
}

/** Loads or offloads a parcel onto a trip (LOAD / UNLOAD without a scan). */
export async function assignParcelToTrip(
  deps: Deps,
  ctx: ServiceCtx,
  input: AssignParcelToTripInput,
): Promise<{ parcelId: string; tripId: string | null; status: ParcelStatus }> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const parcel = await getTenantDoc<ParcelDoc>(
      tx,
      Collections.PARCELS,
      input.parcelId,
      scope.operatorId,
      'Parcel',
    );
    if (input.tripId) {
      await getTenantDoc<TripDoc>(tx, Collections.TRIPS, input.tripId, scope.operatorId, 'Trip');
    }
    tx.update(Collections.PARCELS, parcel.id, {
      tripId: input.tripId,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    audit(tx, ctx, {
      action: 'parcels.assignToTrip',
      resourceType: 'parcel',
      resourceId: parcel.id,
      operatorId: scope.operatorId,
      before: { tripId: parcel.tripId },
      after: { tripId: input.tripId },
    });
    return { parcelId: parcel.id, tripId: input.tripId, status: parcel.status };
  });
}

/** Parcels loaded on one trip, for the crew manifest. */
export async function getTripParcelManifest(
  deps: Deps,
  ctx: ServiceCtx,
  input: ParcelManifestInput,
): Promise<{
  tripId: string;
  parcels: {
    parcelId: string;
    trackingNumber: string;
    status: ParcelStatus;
    destinationStationId: string;
    recipientName: string;
    weightGrams: number;
  }[];
}> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    await getTenantDoc<TripDoc>(tx, Collections.TRIPS, input.tripId, scope.operatorId, 'Trip');
    const rows = await tx.query<ParcelDoc>(Collections.PARCELS, [
      { field: 'operatorId', op: '==', value: scope.operatorId },
      { field: 'tripId', op: '==', value: input.tripId },
    ]);
    return {
      tripId: input.tripId,
      parcels: rows
        .filter((p) => p.status === ParcelStatus.LOADED || p.status === ParcelStatus.IN_TRANSIT)
        .map((p) => ({
          parcelId: p.id,
          trackingNumber: p.trackingNumber,
          status: p.status,
          destinationStationId: p.destinationStationId,
          recipientName: p.recipient.name,
          weightGrams: p.weightGrams,
        }))
        .sort((a, b) => a.trackingNumber.localeCompare(b.trackingNumber)),
    };
  });
}

/** Public tracking: no names, phones or ids; live trip only while loaded or in transit. */
export async function trackParcel(
  deps: Deps,
  input: TrackParcelInput,
): Promise<{
  trackingNumber: string;
  status: ParcelStatus;
  operatorName: string;
  originCityName: string;
  destinationCityName: string;
  events: { status: ParcelStatus; at: string; cityName: string | null }[];
  liveTripId: string | null;
}> {
  return deps.store.runTransaction(async (tx) => {
    const rows = await tx.query<ParcelDoc>(Collections.PARCELS, [
      { field: 'trackingNumber', op: '==', value: input.trackingNumber },
    ]);
    const parcel = rows[0];
    if (!parcel) throw notFound('Parcel');

    const operator = await loadOperator(tx, parcel.operatorId);
    const events = await tx.query<ParcelEventDoc>(parcelEventsPath(parcel.id), []);
    const cityName = async (stationId: string | null): Promise<string | null> => {
      if (!stationId) return null;
      const station = await tx.get<StationDoc>(Collections.STATIONS, stationId);
      return station ? station.cityId : null;
    };

    const timeline: { status: ParcelStatus; at: string; cityName: string | null }[] = [];
    for (const e of events.sort((a, b) => a.at.toMillis() - b.at.toMillis())) {
      timeline.push({
        status: e.toStatus,
        at: new Date(e.at.toMillis()).toISOString(),
        cityName: await cityName(e.stationId),
      });
    }

    return {
      trackingNumber: parcel.trackingNumber,
      status: parcel.status,
      operatorName: operator.name,
      originCityName: parcel.originCityId,
      destinationCityName: parcel.destinationCityId,
      events: timeline,
      liveTripId: PARCEL_STATUSES_WITH_LIVE_LOCATION.includes(parcel.status) ? parcel.tripId : null,
    };
  });
}

/**
 * Collects a parcel against a 6-digit OTP. `parcelCollections/{parcelId}` is created with
 * `create()`, so a second collection aborts the transaction.
 */
export async function collectParcel(
  deps: Deps,
  ctx: ServiceCtx,
  input: CollectParcelInput,
): Promise<{ parcelId: string; collectedAt: string }> {
  const scope = requireTenant(ctx.actor);

  // A failed attempt must be committed, so it is recorded in its own transaction and the error is
  // thrown after that commit (a throw inside one transaction would roll the counter back).
  const check = await deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    const parcel = await tx.get<ParcelDoc>(Collections.PARCELS, input.parcelId);
    if (!parcel || parcel.operatorId !== scope.operatorId) return 'NOT_READY' as const;
    if (!canParcelTransition(parcel.status, ParcelStatus.COLLECTED)) return 'NOT_READY' as const;
    const otp = await tx.get<ParcelOtpDoc>(Collections.PARCEL_OTPS, input.parcelId);
    if (!otp) return 'MISSING' as const;
    if (otp.consumedAt) return 'USED' as const;
    if (otp.lockedAt) return 'LOCKED' as const;
    if (otp.expiresAt.toMillis() < now.toMillis()) return 'EXPIRED' as const;
    if (otp.otpHash === otpHashOf(input.parcelId, input.otp)) return 'OK' as const;
    const attempts = otp.attempts + 1;
    tx.update(Collections.PARCEL_OTPS, input.parcelId, {
      attempts,
      lockedAt: attempts >= PARCEL_OTP_MAX_ATTEMPTS ? now : null,
    });
    return 'INVALID' as const;
  });

  if (check === 'NOT_READY') {
    throw new AppError(AppErrorCode.INVALID_STATE_TRANSITION, 'Parcel is not ready for collection');
  }
  if (check === 'MISSING' || check === 'USED' || check === 'INVALID') {
    throw new AppError(AppErrorCode.OTP_INVALID, 'OTP is incorrect or no longer valid');
  }
  if (check === 'LOCKED') throw new AppError(AppErrorCode.OTP_LOCKED, 'OTP is locked');
  if (check === 'EXPIRED') throw new AppError(AppErrorCode.OTP_EXPIRED, 'OTP has expired');

  return deps.store.runTransaction(
    async (tx) => {
      const now = nowOf(deps);
      assertOperatorActive(await loadOperator(tx, scope.operatorId));
      const parcel = await getTenantDoc<ParcelDoc>(
        tx,
        Collections.PARCELS,
        input.parcelId,
        scope.operatorId,
        'Parcel',
      );
      if (!canParcelTransition(parcel.status, ParcelStatus.COLLECTED)) {
        throw new AppError(
          AppErrorCode.INVALID_STATE_TRANSITION,
          `Parcel is ${parcel.status}; it cannot be collected`,
        );
      }
      await loadStation(tx, input.stationId, scope.operatorId, 'Station');

      const otp = await tx.get<ParcelOtpDoc>(Collections.PARCEL_OTPS, parcel.id);
      if (!otp) throw new AppError(AppErrorCode.OTP_INVALID, 'No collection OTP was issued');
      if (otp.consumedAt) throw new AppError(AppErrorCode.OTP_INVALID, 'OTP already used');
      if (otp.lockedAt) throw new AppError(AppErrorCode.OTP_LOCKED, 'OTP is locked');
      if (otp.expiresAt.toMillis() < now.toMillis()) {
        throw new AppError(AppErrorCode.OTP_EXPIRED, 'OTP has expired');
      }
      if (otp.otpHash !== otpHashOf(parcel.id, input.otp)) {
        throw new AppError(AppErrorCode.OTP_INVALID, 'OTP is incorrect');
      }

      const collection: ParcelCollectionDoc = {
        parcelId: parcel.id,
        operatorId: scope.operatorId,
        collectorName: input.collectorName,
        collectorIdType: input.collectorIdType,
        collectorIdLast4: input.collectorIdLast4,
        signaturePath: input.signaturePath,
        otpVerifiedAt: now,
        confirmedByUid: ctx.actor.uid,
        stationId: input.stationId,
        collectedAt: now,
      };
      tx.create(Collections.PARCEL_COLLECTIONS, parcel.id, asDoc(collection));

      tx.update(Collections.PARCEL_OTPS, parcel.id, { consumedAt: now });
      tx.update(Collections.PARCELS, parcel.id, {
        status: ParcelStatus.COLLECTED,
        collectedAt: now,
        lastEventAt: now,
        lastStationId: input.stationId,
        updatedAt: now,
        updatedBy: ctx.actor.uid,
      });
      appendEvent(tx, parcel, ctx, now, {
        fromStatus: parcel.status,
        toStatus: ParcelStatus.COLLECTED,
        action: 'COLLECT',
        stationId: input.stationId,
        location: null,
        tripId: parcel.tripId,
        deviceId: null,
        notes: null,
      });
      audit(tx, ctx, {
        action: 'parcels.collectParcel',
        resourceType: 'parcel',
        resourceId: parcel.id,
        operatorId: scope.operatorId,
        before: { status: parcel.status },
        after: { status: ParcelStatus.COLLECTED, stationId: input.stationId },
      });

      return { parcelId: parcel.id, collectedAt: new Date(now.toMillis()).toISOString() };
    },
    {
      idempotency: {
        uid: ctx.actor.uid,
        scope: 'parcels-collectParcel',
        key: input.idempotencyKey,
        request: input,
      },
    },
  );
}

/** Re-issues a collection OTP (new code, attempts reset, 72 h TTL). Nothing is sent yet. */
export async function resendCollectionOtp(
  deps: Deps,
  ctx: ServiceCtx,
  input: ResendCollectionOtpInput,
): Promise<{ parcelId: string; expiresAt: string; sentToMasked: string }> {
  const scope = requireTenant(ctx.actor);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const parcel = await getTenantDoc<ParcelDoc>(
      tx,
      Collections.PARCELS,
      input.parcelId,
      scope.operatorId,
      'Parcel',
    );
    if (parcel.status !== ParcelStatus.READY_FOR_COLLECTION) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Parcel is ${parcel.status}; an OTP is issued once it is ready for collection`,
      );
    }

    const otp = randomCode(PARCEL_OTP_LENGTH)
      .replace(/[^0-9]/g, '0')
      .slice(0, PARCEL_OTP_LENGTH);
    const expiresAt = instant(new Date(now.toMillis() + PARCEL_OTP_TTL_HOURS * 60 * 60_000));
    const ttlAt = instant(new Date(expiresAt.toMillis() + OTP_TTL_GRACE_DAYS * 24 * 60 * 60_000));
    const sentToMasked = maskPhone(parcel.recipient.phoneE164);
    const doc: ParcelOtpDoc = {
      parcelId: parcel.id,
      operatorId: scope.operatorId,
      otpHash: otpHashOf(parcel.id, otp),
      issuedAt: now,
      expiresAt,
      attempts: 0,
      lockedAt: null,
      consumedAt: null,
      sentToMasked,
      ttlAt,
    };
    tx.set(Collections.PARCEL_OTPS, parcel.id, asDoc(doc));
    audit(tx, ctx, {
      action: 'parcels.resendCollectionOtp',
      resourceType: 'parcel',
      resourceId: parcel.id,
      operatorId: scope.operatorId,
      after: { sentToMasked },
    });

    return {
      parcelId: parcel.id,
      expiresAt: new Date(expiresAt.toMillis()).toISOString(),
      sentToMasked,
    };
  });
}

/** Cancels a parcel before collection. Refunds are a Week 6 settlement concern. */
export async function cancelParcel(
  deps: Deps,
  ctx: ServiceCtx,
  input: CancelParcelInput,
): Promise<{ parcelId: string; status: ParcelStatus }> {
  const scope = requireTenant(ctx.actor, input.targetOperatorId);

  return deps.store.runTransaction(async (tx) => {
    const now = nowOf(deps);
    assertOperatorActive(await loadOperator(tx, scope.operatorId));
    const parcel = await getTenantDoc<ParcelDoc>(
      tx,
      Collections.PARCELS,
      input.parcelId,
      scope.operatorId,
      'Parcel',
    );
    if (!canParcelTransition(parcel.status, ParcelStatus.CANCELLED)) {
      throw new AppError(
        AppErrorCode.INVALID_STATE_TRANSITION,
        `Parcel is ${parcel.status}; it cannot be cancelled`,
      );
    }
    tx.update(Collections.PARCELS, parcel.id, {
      status: ParcelStatus.CANCELLED,
      lastEventAt: now,
      updatedAt: now,
      updatedBy: ctx.actor.uid,
    });
    appendEvent(tx, parcel, ctx, now, {
      fromStatus: parcel.status,
      toStatus: ParcelStatus.CANCELLED,
      action: 'CANCEL',
      stationId: parcel.lastStationId,
      location: null,
      tripId: parcel.tripId,
      deviceId: null,
      notes: input.reason,
    });
    audit(tx, ctx, {
      action: 'parcels.cancelParcel',
      resourceType: 'parcel',
      resourceId: parcel.id,
      operatorId: scope.operatorId,
      before: { status: parcel.status },
      after: { status: ParcelStatus.CANCELLED, reason: input.reason },
    });
    return { parcelId: parcel.id, status: ParcelStatus.CANCELLED };
  });
}

/** Re-exported so handlers and tests share one list of scan actions. */
export { ParcelScanAction, Permission };
