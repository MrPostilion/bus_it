/**
 * Payments background jobs (docs/API_SPECIFICATION.md "Background (Week 3)").
 *
 * `reconcilePending` polls the provider for payments still INITIATED/PENDING after the grace
 * window, so a lost webhook cannot leave a paid customer without a ticket. It reuses the same
 * `applyVerifiedPaymentResult` path as the webhook, so confirmation is idempotent.
 *
 * `expireStalePayments` marks payments EXPIRED once their window has passed and no provider
 * confirmation arrived; the booking is left to the inventory sweeper.
 */
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { Collections, PaymentStatus, type PaymentDoc } from '@bus-it/shared';
import { SCHEDULER_REGION } from '../../lib/config.js';
import { createLogger } from '../../lib/logger.js';
import { instant, type Store } from '../../lib/store.js';
import { providerFor } from './providers.js';

const log = createLogger({ job: 'payments-background' });

/** Only poll payments older than this; younger ones may still be in flight at the provider. */
export const RECONCILE_GRACE_MS = 30_000;
/** Payments per run. */
const BATCH = 50;

export interface ReconcileResult {
  polled: number;
  confirmed: number;
  failed: number;
  stillPending: number;
  expired: number;
}

export interface ReconcileDeps {
  store: Store;
  now: ReturnType<typeof instant>;
  /** Applies a verified provider outcome; injected so tests avoid Firestore transactions. */
  apply: (
    paymentId: string,
    outcome: {
      status: 'SUCCESSFUL' | 'FAILED';
      providerTransactionId: string | null;
      failureReason: string | null;
      via: 'STATUS_QUERY';
    },
  ) => Promise<unknown>;
}

/**
 * Polls the provider for pending payments. Pure over injected deps so it is unit-tested
 * without the emulator.
 */
export async function reconcilePendingPayments(deps: ReconcileDeps): Promise<ReconcileResult> {
  const nowMs = deps.now.toMillis();
  const pending = await deps.store.query<PaymentDoc>(
    Collections.PAYMENTS,
    [{ field: 'status', op: 'in', value: [PaymentStatus.INITIATED, PaymentStatus.PENDING] }],
    BATCH,
  );

  const result: ReconcileResult = {
    polled: 0,
    confirmed: 0,
    failed: 0,
    stillPending: 0,
    expired: 0,
  };

  for (const payment of pending) {
    if (payment.isMock) continue;
    if (nowMs - payment.createdAt.toMillis() < RECONCILE_GRACE_MS) continue;

    result.polled += 1;
    const provider = providerFor(payment.provider);
    const status = await provider.status(payment.paymentReference, payment.providerTransactionId);

    if (status.status === 'SUCCESSFUL') {
      await deps.apply(payment.id, {
        status: 'SUCCESSFUL',
        providerTransactionId: status.providerTransactionId,
        failureReason: null,
        via: 'STATUS_QUERY',
      });
      result.confirmed += 1;
      continue;
    }
    if (status.status === 'FAILED') {
      await deps.apply(payment.id, {
        status: 'FAILED',
        providerTransactionId: status.providerTransactionId,
        failureReason: status.failureReason ?? 'Provider reported failure',
        via: 'STATUS_QUERY',
      });
      result.failed += 1;
      continue;
    }
    if (payment.expiresAt.toMillis() <= nowMs) {
      await deps.store.runTransaction(async (tx) => {
        const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, payment.id);
        if (!current) return;
        if (
          current.status !== PaymentStatus.INITIATED &&
          current.status !== PaymentStatus.PENDING
        ) {
          return;
        }
        tx.update(Collections.PAYMENTS, current.id, {
          status: PaymentStatus.EXPIRED,
          updatedAt: deps.now,
          updatedBy: 'system',
        });
      });
      result.expired += 1;
      continue;
    }
    result.stillPending += 1;
  }

  return result;
}

/** Every two minutes in europe-west1. */
export const reconcilePending = onSchedule(
  {
    schedule: 'every 2 minutes',
    region: SCHEDULER_REGION,
    timeZone: 'Africa/Lusaka',
    memory: '256MiB',
    timeoutSeconds: 120,
    maxInstances: 1,
  },
  async () => {
    const { defaultDeps } = await import('../../lib/service-kit.js');
    const { applyVerifiedPaymentResult } = await import('./payment-service.js');
    const deps = defaultDeps();
    const ctx = {
      actor: {
        uid: 'system',
        role: 'PLATFORM_SUPER_ADMIN' as const,
        operatorId: null,
        permissions: new Set<string>(),
        isPlatform: true,
        claimsVersion: 0,
      },
      audit: {
        correlationId: 'reconcilePending',
        appCheckVerified: true,
        log,
      },
    };
    const result = await reconcilePendingPayments({
      store: deps.store,
      now: instant(new Date()),
      apply: (paymentId, outcome) =>
        applyVerifiedPaymentResult(deps, ctx as never, paymentId, outcome),
    });
    if (result.polled > 0) log.info('reconcilePending', { ...result });
  },
);
