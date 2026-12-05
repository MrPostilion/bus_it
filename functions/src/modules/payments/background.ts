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
import {
  assertTransition,
  Collections,
  PAYMENT_TRANSITIONS,
  PaymentStatus,
  type PaymentDoc,
  type PaymentProviderId,
} from '@bus-it/shared';
import { SCHEDULER_REGION } from '../../lib/config.js';
import { toAppError } from '../../lib/errors.js';
import { createLogger } from '../../lib/logger.js';
import { QR_SECRETS } from '../../lib/qr.js';
import { instant, type Store } from '../../lib/store.js';
import type { VerifiedOutcome } from './payment-service.js';
import { providerFor as defaultProviderFor, type PaymentProvider } from './providers.js';

const log = createLogger({ job: 'payments-background' });

/** Only poll payments older than this; younger ones may still be in flight at the provider. */
export const RECONCILE_GRACE_MS = 30_000;
/** Payments per run, oldest first. */
const BATCH = 50;

export interface ReconcileResult {
  polled: number;
  confirmed: number;
  failed: number;
  stillPending: number;
  expired: number;
  /** Payments whose processing threw; logged and skipped so the rest of the batch still runs. */
  errors: number;
}

export interface ReconcileDeps {
  store: Store;
  now: ReturnType<typeof instant>;
  /** Applies a verified provider outcome; injected so tests avoid Firestore transactions. */
  apply: (
    paymentId: string,
    outcome: VerifiedOutcome & { via: 'STATUS_QUERY' },
  ) => Promise<unknown>;
  /** Provider resolver; injectable for tests. */
  providerFor?: (id: PaymentProviderId) => PaymentProvider;
}

/**
 * Polls the provider for pending payments. Pure over injected deps so it is unit-tested
 * without the emulator.
 *
 * H3: every payment is processed in its own try/catch (a poison payment is logged and counted,
 * never blocks the batch), the batch is ordered oldest first, and the provider's amount and
 * currency are passed through so the verified-result path can reject mismatches. Expiry is
 * always safe because a later verified success is still recorded (docs/adr/0020), so a payment
 * past its window is expired even when its provider cannot be queried, and mock payments (never
 * polled) still expire.
 */
export async function reconcilePendingPayments(deps: ReconcileDeps): Promise<ReconcileResult> {
  const nowMs = deps.now.toMillis();
  const resolve = deps.providerFor ?? defaultProviderFor;
  const pending = await deps.store.query<PaymentDoc>(
    Collections.PAYMENTS,
    [{ field: 'status', op: 'in', value: [PaymentStatus.INITIATED, PaymentStatus.PENDING] }],
    BATCH,
    { field: 'createdAt', direction: 'asc' },
  );

  const result: ReconcileResult = {
    polled: 0,
    confirmed: 0,
    failed: 0,
    stillPending: 0,
    expired: 0,
    errors: 0,
  };

  const expire = async (payment: PaymentDoc): Promise<void> => {
    await deps.store.runTransaction(async (tx) => {
      const current = await tx.get<PaymentDoc>(Collections.PAYMENTS, payment.id);
      if (!current) return;
      if (current.status !== PaymentStatus.INITIATED && current.status !== PaymentStatus.PENDING) {
        return;
      }
      assertTransition('payment', PAYMENT_TRANSITIONS, current.status, PaymentStatus.EXPIRED);
      tx.update(Collections.PAYMENTS, current.id, {
        status: PaymentStatus.EXPIRED,
        updatedAt: deps.now,
        updatedBy: 'system',
      });
    });
    result.expired += 1;
  };

  for (const payment of pending) {
    if (nowMs - payment.createdAt.toMillis() < RECONCILE_GRACE_MS) continue;
    const pastExpiry = payment.expiresAt.toMillis() <= nowMs;
    try {
      if (payment.isMock) {
        // Mocks are driven by payments-mockCompletePayment, never polled; they still expire.
        if (pastExpiry) await expire(payment);
        continue;
      }

      result.polled += 1;
      let status: Awaited<ReturnType<PaymentProvider['status']>>;
      try {
        status = await resolve(payment.provider).status(
          payment.paymentReference,
          payment.providerTransactionId,
        );
      } catch (err) {
        if (!pastExpiry) throw err;
        log.warn('reconcilePending provider unavailable; expiring', {
          paymentId: payment.id,
          code: toAppError(err).code,
        });
        await expire(payment);
        continue;
      }

      if (status.status === 'SUCCESSFUL' || status.status === 'FAILED') {
        await deps.apply(payment.id, {
          status: status.status,
          providerTransactionId: status.providerTransactionId,
          failureReason:
            status.status === 'FAILED'
              ? (status.failureReason ?? 'Provider reported failure')
              : null,
          via: 'STATUS_QUERY',
          amountMinor: status.amountMinor,
          currency: status.currency,
        });
        if (status.status === 'SUCCESSFUL') result.confirmed += 1;
        else result.failed += 1;
        continue;
      }
      if (pastExpiry) {
        await expire(payment);
        continue;
      }
      result.stillPending += 1;
    } catch (err) {
      result.errors += 1;
      // Ids and codes only: no msisdn, no provider payloads (CLAUDE.md rule 13).
      log.error('reconcilePending payment failed', {
        paymentId: payment.id,
        provider: payment.provider,
        code: toAppError(err).code,
      });
    }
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
    // H11: confirmation issues QR-signed tickets, so the signing key must be bound here.
    secrets: [...QR_SECRETS],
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
    if (result.polled > 0 || result.errors > 0) log.info('reconcilePending', { ...result });
  },
);
