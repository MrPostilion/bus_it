/**
 * Week 5: parcel registration, scan transitions, manifest, public tracking, OTP collection and
 * cancellation. Pure over the in-memory store; no emulator.
 */
import { beforeEach, describe, expect, it } from 'vitest';

// The mock provider refuses production; the suite runs as the emulator.
process.env.FUNCTIONS_EMULATOR = 'true';
import {
  Collections,
  ParcelPaymentStatus,
  ParcelScanAction,
  ParcelStatus,
  Role,
  type ParcelDoc,
  type ParcelEventDoc,
  type ParcelOtpDoc,
} from '@bus-it/shared';
import {
  cancelParcel,
  collectParcel,
  getTripParcelManifest,
  registerParcel,
  resendCollectionOtp,
  scanParcel,
  trackParcel,
  otpHashOf,
} from '../src/modules/parcels/service.js';
import { parcelEventsPath } from '../src/lib/paths.js';
import {
  applyVerifiedPaymentResult,
  initiatePayment,
} from '../src/modules/payments/payment-service.js';
import { generateKeyPair, setQrKeyPairForTests } from '../src/lib/qr.js';
import { instant } from '../src/lib/store.js';
import { actor, codeOf, makeEnv, type TestEnv } from './helpers/memory.js';
import { seedOpenShift, seedOperator, seedStation } from './helpers/fixtures.js';
import { seedTrip } from './helpers/week2.js';

let env: TestEnv;
const NOW_MS = Date.parse('2026-03-01T08:00:00.000Z');
const clerk = () => actor(Role.PARCEL_AGENT, 'op1', 'clerk1');
const manager = () => actor(Role.OPERATOR_ADMIN, 'op1', 'mgr1');

const baseInput = (over: Record<string, unknown> = {}) => ({
  sender: { name: 'Mwila Banda', phoneE164: '+260971111111' },
  recipient: { name: 'Chanda Zulu', phoneE164: '+260972222222' },
  originStationId: 'st-lsk',
  destinationStationId: 'st-ndl',
  description: 'Spare part',
  weightGrams: 2500,
  dimensionsCm: null,
  declaredValueMinor: 50_000,
  chargeMinor: 8_000,
  tripId: null,
  handlingInstructions: null,
  photoPath: null,
  externalMerchantReference: null,
  paymentMethod: 'CASH' as const,
  idempotencyKey: 'idem-1',
  ...over,
});

beforeEach(() => {
  env = makeEnv();
  setQrKeyPairForTests(generateKeyPair('test-1'));
  seedOperator(env.store, 'op1');
  seedOperator(env.store, 'op2');
  seedStation(env.store, 'st-lsk', 'lusaka', 'op1');
  seedStation(env.store, 'st-ndl', 'ndola', 'op1');
  seedStation(env.store, 'st-other', 'kitwe', 'op2');
  seedOpenShift(env.store, 'shift-clerk1', 'clerk1', 'op1');
});

describe('parcels-registerParcel', () => {
  it('creates an accepted parcel with a tracking number, label token and REGISTER event', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());

    expect(out.status).toBe(ParcelStatus.ACCEPTED);
    expect(out.trackingNumber).toMatch(/^PC-[A-Z0-9]{10}$/);
    expect(out.labelToken.startsWith('BIP1.')).toBe(true);

    const doc = env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId);
    expect(doc?.operatorId).toBe('op1');
    expect(doc?.paymentStatus).toBe(ParcelPaymentStatus.PAID);
    expect(doc?.originCityId).toBe('lusaka');
    expect(doc?.destinationCityId).toBe('ndola');
    expect(env.store.all(parcelEventsPath(out.parcelId))).toHaveLength(1);
    expect(env.store.audits()).toHaveLength(1);
  });

  it('registers a mobile-money parcel unpaid and awaiting payment', async () => {
    const out = await registerParcel(
      env.deps,
      clerk(),
      baseInput({ paymentMethod: 'MOBILE_MONEY' }),
    );
    const parcel = env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId);
    expect(parcel?.paymentStatus).toBe(ParcelPaymentStatus.UNPAID);
    expect(parcel?.status).toBe(ParcelStatus.REGISTERED);
    expect(parcel?.paymentId).toBeNull();
  });

  it("returns NOT_FOUND for another tenant's station", async () => {
    const code = await codeOf(
      registerParcel(env.deps, clerk(), baseInput({ destinationStationId: 'st-other' })),
    );
    expect(code).toBe('NOT_FOUND');
  });

  it('rejects identical origin and destination', async () => {
    const code = await codeOf(
      registerParcel(env.deps, clerk(), baseInput({ destinationStationId: 'st-lsk' })),
    );
    expect(code).toBe('VALIDATION_FAILED');
  });

  it('replays the same idempotency key without creating a second parcel', async () => {
    const first = await registerParcel(env.deps, clerk(), baseInput());
    const second = await registerParcel(env.deps, clerk(), baseInput());
    expect(second.parcelId).toBe(first.parcelId);
    expect(env.store.all(Collections.PARCELS)).toHaveLength(1);
  });
});

describe('parcels-scanParcel', () => {
  let parcelId: string;
  let trackingNumber: string;

  beforeEach(async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    parcelId = out.parcelId;
    trackingNumber = out.trackingNumber;
  });

  it('walks ACCEPTED → AWAITING_DISPATCH → LOADED → IN_TRANSIT → ARRIVED', async () => {
    seedTrip(env.store, 't1', 'op1');

    const queued = await scanParcel(env.deps, clerk(), {
      trackingNumber,
      action: ParcelScanAction.QUEUE_FOR_DISPATCH,
      stationId: 'st-lsk',
      tripId: null,
      location: null,
      notes: null,
    });
    expect(queued.toStatus).toBe(ParcelStatus.AWAITING_DISPATCH);

    const loaded = await scanParcel(env.deps, clerk(), {
      trackingNumber,
      action: ParcelScanAction.LOAD,
      stationId: 'st-lsk',
      tripId: 't1',
      location: { lat: -15.4, lng: 28.3 },
      notes: null,
    });
    expect(loaded.toStatus).toBe(ParcelStatus.LOADED);

    const departed = await scanParcel(env.deps, clerk(), {
      trackingNumber,
      action: ParcelScanAction.DEPART,
      stationId: 'st-lsk',
      tripId: 't1',
      location: null,
      notes: null,
    });
    expect(departed.toStatus).toBe(ParcelStatus.IN_TRANSIT);

    const arrived = await scanParcel(env.deps, clerk(), {
      trackingNumber,
      action: ParcelScanAction.ARRIVE,
      stationId: 'st-ndl',
      tripId: 't1',
      location: null,
      notes: null,
    });
    expect(arrived.toStatus).toBe(ParcelStatus.ARRIVED);
    expect(env.store.all(parcelEventsPath(parcelId))).toHaveLength(5);
  });

  it('rejects an illegal transition', async () => {
    const code = await codeOf(
      scanParcel(env.deps, clerk(), {
        trackingNumber,
        action: ParcelScanAction.ARRIVE,
        stationId: 'st-ndl',
        tripId: null,
        location: null,
        notes: null,
      }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });

  it('requires a tripId for LOAD', async () => {
    await scanParcel(env.deps, clerk(), {
      trackingNumber,
      action: ParcelScanAction.QUEUE_FOR_DISPATCH,
      stationId: 'st-lsk',
      tripId: null,
      location: null,
      notes: null,
    });
    const code = await codeOf(
      scanParcel(env.deps, clerk(), {
        trackingNumber,
        action: ParcelScanAction.LOAD,
        stationId: 'st-lsk',
        tripId: null,
        location: null,
        notes: null,
      }),
    );
    expect(code).toBe('VALIDATION_FAILED');
  });

  it('accepts a signed label token instead of a tracking number', async () => {
    const doc = env.store.peek<ParcelDoc>(Collections.PARCELS, parcelId);
    const out = await scanParcel(env.deps, clerk(), {
      labelToken: doc?.labelToken as string,
      action: ParcelScanAction.QUEUE_FOR_DISPATCH,
      stationId: 'st-lsk',
      tripId: null,
      location: null,
      notes: null,
    });
    expect(out.parcelId).toBe(parcelId);
  });

  it('rejects a token that is not a parcel label', async () => {
    const code = await codeOf(
      scanParcel(env.deps, clerk(), {
        labelToken: 'BIT1.abc.def',
        action: ParcelScanAction.QUEUE_FOR_DISPATCH,
        stationId: 'st-lsk',
        tripId: null,
        location: null,
        notes: null,
      }),
    );
    expect(code).toBe('VALIDATION_FAILED');
  });
});

describe('parcels-getTripParcelManifest', () => {
  it('lists only loaded and in-transit parcels for the trip', async () => {
    seedTrip(env.store, 't1', 'op1');
    const a = await registerParcel(env.deps, clerk(), baseInput({ idempotencyKey: 'k-a' }));
    const b = await registerParcel(env.deps, clerk(), baseInput({ idempotencyKey: 'k-b' }));

    for (const p of [a, b]) {
      await scanParcel(env.deps, clerk(), {
        trackingNumber: p.trackingNumber,
        action: ParcelScanAction.QUEUE_FOR_DISPATCH,
        stationId: 'st-lsk',
        tripId: null,
        location: null,
        notes: null,
      });
    }
    await scanParcel(env.deps, clerk(), {
      trackingNumber: a.trackingNumber,
      action: ParcelScanAction.LOAD,
      stationId: 'st-lsk',
      tripId: 't1',
      location: null,
      notes: null,
    });

    const out = await getTripParcelManifest(env.deps, manager(), { tripId: 't1' });
    expect(out.parcels).toHaveLength(1);
    expect(out.parcels[0]?.trackingNumber).toBe(a.trackingNumber);
    expect(out.parcels[0]?.recipientName).toBe('Chanda Zulu');
  });
});

describe('parcels-trackParcel', () => {
  it('returns a public view with no names or phone numbers', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    const view = await trackParcel(env.deps, { trackingNumber: out.trackingNumber });

    expect(view.status).toBe(ParcelStatus.ACCEPTED);
    expect(view.operatorName).toBe('Operator op1');
    expect(view.originCityName).toBe('lusaka');
    expect(view.events).toHaveLength(1);
    expect(view.liveTripId).toBeNull();
    expect(JSON.stringify(view)).not.toContain('+260971111111');
    expect(JSON.stringify(view)).not.toContain('Mwila Banda');
  });

  it('returns NOT_FOUND for an unknown tracking number', async () => {
    const code = await codeOf(trackParcel(env.deps, { trackingNumber: 'PC-NOTREAL123' }));
    expect(code).toBe('NOT_FOUND');
  });
});

describe('parcels-collectParcel', () => {
  let parcelId: string;

  const readyForCollection = async (): Promise<string> => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    seedTrip(env.store, 't1', 'op1');
    const steps: [ParcelScanAction, string | null][] = [
      [ParcelScanAction.QUEUE_FOR_DISPATCH, null],
      [ParcelScanAction.LOAD, 't1'],
      [ParcelScanAction.DEPART, 't1'],
      [ParcelScanAction.ARRIVE, 't1'],
      [ParcelScanAction.READY_FOR_COLLECTION, 't1'],
    ];
    for (const [action, tripId] of steps) {
      await scanParcel(env.deps, clerk(), {
        trackingNumber: out.trackingNumber,
        action,
        stationId: 'st-ndl',
        tripId,
        location: null,
        notes: null,
      });
    }
    return out.parcelId;
  };

  const seedOtp = (over: Partial<ParcelOtpDoc> = {}): void => {
    env.store.seed(Collections.PARCEL_OTPS, parcelId, {
      parcelId,
      operatorId: 'op1',
      otpHash: otpHashOf(parcelId, '123456'),
      issuedAt: instant(new Date(NOW_MS)),
      expiresAt: instant(new Date(NOW_MS + 60 * 60_000)),
      attempts: 0,
      lockedAt: null,
      consumedAt: null,
      sentToMasked: '***2222',
      ttlAt: instant(new Date(NOW_MS + 8 * 24 * 60 * 60_000)),
      ...over,
    });
  };

  const collectInput = (over: Record<string, unknown> = {}) => ({
    parcelId,
    otp: '123456',
    collectorName: 'Chanda Zulu',
    collectorIdType: 'NRC' as const,
    collectorIdLast4: '1234',
    signaturePath: null,
    stationId: 'st-ndl',
    idempotencyKey: 'collect-1',
    ...over,
  });

  beforeEach(async () => {
    parcelId = await readyForCollection();
  });

  it('collects with a valid OTP and writes the collection doc once', async () => {
    seedOtp();
    const out = await collectParcel(env.deps, clerk(), collectInput());

    expect(out.parcelId).toBe(parcelId);
    expect(env.store.peek<ParcelDoc>(Collections.PARCELS, parcelId)?.status).toBe(
      ParcelStatus.COLLECTED,
    );
    expect(env.store.all(Collections.PARCEL_COLLECTIONS)).toHaveLength(1);
    expect(
      env.store.peek<ParcelOtpDoc>(Collections.PARCEL_OTPS, parcelId)?.consumedAt,
    ).not.toBeNull();
  });

  it('rejects a wrong OTP and counts the attempt', async () => {
    seedOtp();
    const code = await codeOf(collectParcel(env.deps, clerk(), collectInput({ otp: '000000' })));
    expect(code).toBe('OTP_INVALID');
    expect(env.store.peek<ParcelOtpDoc>(Collections.PARCEL_OTPS, parcelId)?.attempts).toBe(1);
  });

  it('locks the OTP after five wrong attempts', async () => {
    seedOtp({ attempts: 4 });
    const code = await codeOf(collectParcel(env.deps, clerk(), collectInput({ otp: '000000' })));
    expect(code).toBe('OTP_INVALID');
    expect(
      env.store.peek<ParcelOtpDoc>(Collections.PARCEL_OTPS, parcelId)?.lockedAt,
    ).not.toBeNull();

    const locked = await codeOf(collectParcel(env.deps, clerk(), collectInput()));
    expect(locked).toBe('OTP_LOCKED');
  });

  it('rejects an expired OTP', async () => {
    seedOtp({ expiresAt: instant(new Date(NOW_MS - 1000)) });
    const code = await codeOf(collectParcel(env.deps, clerk(), collectInput()));
    expect(code).toBe('OTP_EXPIRED');
  });

  it('rejects a second collection of the same parcel', async () => {
    seedOtp();
    await collectParcel(env.deps, clerk(), collectInput());
    const code = await codeOf(
      collectParcel(env.deps, clerk(), collectInput({ idempotencyKey: 'collect-2' })),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });

  it('rejects collection before the parcel is ready', async () => {
    const fresh = await registerParcel(env.deps, clerk(), baseInput({ idempotencyKey: 'k-fresh' }));
    const code = await codeOf(
      collectParcel(env.deps, clerk(), collectInput({ parcelId: fresh.parcelId })),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });
});

describe('parcels-resendCollectionOtp', () => {
  it('issues a new OTP only when the parcel is ready for collection', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    const code = await codeOf(resendCollectionOtp(env.deps, clerk(), { parcelId: out.parcelId }));
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });

  it('writes a masked recipient and a 72-hour expiry', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    env.store.seed(Collections.PARCELS, out.parcelId, {
      ...(env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId) as ParcelDoc),
      status: ParcelStatus.READY_FOR_COLLECTION,
    });
    const resend = await resendCollectionOtp(env.deps, clerk(), { parcelId: out.parcelId });
    expect(resend.sentToMasked).toBe('***2222');
    expect(Date.parse(resend.expiresAt)).toBe(NOW_MS + 72 * 60 * 60_000);
    expect(env.store.peek<ParcelOtpDoc>(Collections.PARCEL_OTPS, out.parcelId)?.attempts).toBe(0);
  });
});

describe('parcels-cancelParcel', () => {
  it('cancels an accepted parcel and appends a CANCEL event', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    const res = await cancelParcel(env.deps, manager(), {
      parcelId: out.parcelId,
      reason: 'Sender withdrew the parcel',
      requestRefund: true,
    });
    expect(res.status).toBe(ParcelStatus.CANCELLED);
    const events = env.store.all<ParcelEventDoc>(parcelEventsPath(out.parcelId));
    expect(events.some((e) => e.action === 'CANCEL')).toBe(true);
  });

  it('refuses to cancel a collected parcel', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    env.store.seed(Collections.PARCELS, out.parcelId, {
      ...(env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId) as ParcelDoc),
      status: ParcelStatus.COLLECTED,
    });
    const code = await codeOf(
      cancelParcel(env.deps, manager(), {
        parcelId: out.parcelId,
        reason: 'Too late',
        requestRefund: false,
      }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });
});

describe('parcel mobile-money payment', () => {
  it('initiates a PARCEL payment for the charge and marks the parcel paid on success', async () => {
    const out = await registerParcel(
      env.deps,
      clerk(),
      baseInput({ paymentMethod: 'MOBILE_MONEY' }),
    );
    const view = await initiatePayment(env.deps, clerk(), {
      parcelId: out.parcelId,
      provider: 'MOCK',
      payerMsisdn: '+260971111111',
      idempotencyKey: 'idem-parcel-pay-1',
    });
    expect(view.parcelId).toBe(out.parcelId);
    expect(view.bookingId).toBeNull();
    expect(view.amountMinor).toBe(
      env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId)?.chargeMinor,
    );

    await applyVerifiedPaymentResult(env.deps, clerk(), view.paymentId, {
      status: 'SUCCESSFUL',
      providerTransactionId: 'prov-1',
      failureReason: null,
      via: 'WEBHOOK',
      amountMinor: 8_000,
      currency: 'ZMW',
    });

    const parcel = env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId);
    expect(parcel?.paymentStatus).toBe(ParcelPaymentStatus.PAID);
    expect(parcel?.paymentId).toBe(view.paymentId);
    const events = env.store.all<ParcelEventDoc>(parcelEventsPath(out.parcelId));
    expect(events.some((e) => e.action === 'PAYMENT')).toBe(true);
  });

  it('refuses to initiate payment for an already-paid parcel', async () => {
    const out = await registerParcel(env.deps, clerk(), baseInput());
    env.store.seed(Collections.PARCELS, out.parcelId, {
      ...(env.store.peek<ParcelDoc>(Collections.PARCELS, out.parcelId) as ParcelDoc),
      paymentStatus: ParcelPaymentStatus.PAID,
    });
    const code = await codeOf(
      initiatePayment(env.deps, clerk(), {
        parcelId: out.parcelId,
        provider: 'MOCK',
        payerMsisdn: '+260971111111',
        idempotencyKey: 'idem-parcel-pay-2',
      }),
    );
    expect(code).toBe('INVALID_STATE_TRANSITION');
  });
});
