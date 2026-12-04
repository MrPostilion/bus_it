/**
 * `payments-webhook` HTTP endpoint (docs/adr/0009, docs/API_SPECIFICATION.md §3).
 *
 * POST /v1/payments/webhooks/{provider}
 *
 * Order of operations matters:
 *  1. resolve the provider adapter (unknown/disabled → 404, mock only outside production)
 *  2. verify the HMAC over the RAW body in constant time and the timestamp window
 *  3. store a durable receipt keyed by provider event id (`create()` → duplicate detection)
 *  4. process transactionally through the same path as the status query
 *
 * A duplicate event returns 200 `duplicate` without reprocessing. A processing failure after
 * the receipt is stored returns 200 so the provider stops retrying; reconciliation picks it up.
 */
import { onRequest } from 'firebase-functions/v2/https';
import { createHash } from 'node:crypto';
import {
  AppErrorCode,
  Collections,
  PaymentProviderId,
  type PaymentWebhookDoc,
} from '@bus-it/shared';
import { REGION } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';
import { createLogger } from '../../lib/logger.js';
import { resolveCorrelationId } from '../../lib/correlation.js';
import { instant } from '../../lib/store.js';
import { defaultDeps } from '../../lib/service-kit.js';
import { applyVerifiedPaymentResult } from './payment-service.js';
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  providerFor,
  timestampWithinTolerance,
  verifySignature,
  webhookReceiptId,
} from './providers.js';

/** Secret per provider; the mock uses a fixed dev secret and is refused in production. */
const WEBHOOK_SECRETS: Partial<Record<PaymentProviderId, string>> = {
  [PaymentProviderId.MOCK]: process.env.MOCK_WEBHOOK_SECRET ?? 'mock-webhook-secret',
};

interface WebhookBody {
  eventId?: unknown;
  paymentReference?: unknown;
  status?: unknown;
  providerTransactionId?: unknown;
  amountMinor?: unknown;
  failureReason?: unknown;
}

const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const asNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export const paymentsWebhook = onRequest(
  { region: REGION, cors: false, invoker: 'public' },
  async (req, res) => {
    const correlationId = resolveCorrelationId(req.headers as Record<string, string | undefined>);
    res.set('x-correlation-id', correlationId);
    const log = createLogger({ correlationId, callable: 'payments-webhook' });

    if (req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const providerId = String(req.path.split('/').pop() ?? '').toUpperCase();
    if (!(providerId in PaymentProviderId)) {
      res.status(404).json({ error: 'UNKNOWN_PROVIDER' });
      return;
    }
    const provider = providerId as PaymentProviderId;

    try {
      providerFor(provider);
    } catch {
      res.status(404).json({ error: 'PROVIDER_DISABLED' });
      return;
    }

    const secret = WEBHOOK_SECRETS[provider];
    if (!secret) {
      res.status(404).json({ error: 'PROVIDER_DISABLED' });
      return;
    }

    // Raw body is required for the HMAC: never re-serialise the parsed JSON.
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : req.rawBody.toString('utf8');
    const signature = req.get(SIGNATURE_HEADER);
    if (!verifySignature(secret, rawBody, signature)) {
      log.warn('webhook signature invalid', { provider });
      res.status(401).json({ error: AppErrorCode.WEBHOOK_SIGNATURE_INVALID });
      return;
    }
    const nowMs = Date.now();
    if (!timestampWithinTolerance(req.get(TIMESTAMP_HEADER), nowMs)) {
      log.warn('webhook replay window exceeded', { provider });
      res.status(409).json({ error: AppErrorCode.WEBHOOK_REPLAYED });
      return;
    }

    let body: WebhookBody;
    try {
      body = JSON.parse(rawBody) as WebhookBody;
    } catch {
      res.status(400).json({ error: 'MALFORMED_BODY' });
      return;
    }
    const eventId = asString(body.eventId);
    const paymentReference = asString(body.paymentReference);
    if (!eventId || !paymentReference) {
      res.status(400).json({ error: 'MALFORMED_BODY' });
      return;
    }

    const deps = defaultDeps();
    const now = instant(new Date(nowMs));
    const receiptId = webhookReceiptId(provider, eventId);
    const receipt: PaymentWebhookDoc = {
      provider,
      providerEventId: eventId,
      paymentReference,
      receivedAt: now,
      signatureValid: true,
      payloadSha256: createHash('sha256').update(rawBody).digest('hex'),
      payloadRedacted: {
        eventId,
        paymentReference,
        status: asString(body.status),
        amountMinor: asNumber(body.amountMinor),
      },
      processingStatus: 'RECEIVED',
      processedAt: null,
      error: null,
      correlationId,
    };

    // Durable receipt first: a duplicate event is detected by create() failing.
    try {
      await deps.store.runTransaction(async (tx) => {
        tx.create(
          Collections.PAYMENT_WEBHOOKS,
          receiptId,
          receipt as unknown as Record<string, unknown>,
        );
      });
    } catch {
      res.status(200).json({ status: 'duplicate' });
      return;
    }

    try {
      const payment = await deps.store.query<{ id: string; paymentReference: string }>(
        Collections.PAYMENTS,
        [{ field: 'paymentReference', op: '==', value: paymentReference }],
        1,
      );
      const found = payment[0];
      if (!found) {
        await deps.store.runTransaction(async (tx) => {
          tx.update(Collections.PAYMENT_WEBHOOKS, receiptId, {
            processingStatus: 'IGNORED',
            processedAt: instant(new Date()),
            error: 'PAYMENT_NOT_FOUND',
          });
        });
        res.status(200).json({ status: 'ignored' });
        return;
      }

      const status = asString(body.status);
      const outcome =
        status === 'SUCCESSFUL' || status === 'SUCCESS'
          ? 'SUCCESSFUL'
          : status === 'FAILED'
            ? 'FAILED'
            : null;
      if (!outcome) {
        await deps.store.runTransaction(async (tx) => {
          tx.update(Collections.PAYMENT_WEBHOOKS, receiptId, {
            processingStatus: 'IGNORED',
            processedAt: instant(new Date()),
            error: 'UNHANDLED_STATUS',
          });
        });
        res.status(200).json({ status: 'ignored' });
        return;
      }

      await applyVerifiedPaymentResult(
        deps,
        {
          actor: {
            uid: 'system:webhook',
            role: 'PLATFORM_SUPER_ADMIN',
            operatorId: null,
            permissions: new Set(),
          },
          audit: { correlationId, appCheckVerified: true, log },
        } as never,
        found.id,
        {
          status: outcome,
          providerTransactionId: asString(body.providerTransactionId),
          failureReason: asString(body.failureReason),
          via: 'WEBHOOK',
        },
      );

      await deps.store.runTransaction(async (tx) => {
        tx.update(Collections.PAYMENT_WEBHOOKS, receiptId, {
          processingStatus: 'PROCESSED',
          processedAt: instant(new Date()),
        });
      });
      res.status(200).json({ status: 'processed' });
    } catch (err) {
      const message = err instanceof AppError ? err.code : 'PROCESSING_FAILED';
      log.error('webhook processing failed', { provider, receiptId, message });
      try {
        await deps.store.runTransaction(async (tx) => {
          tx.update(Collections.PAYMENT_WEBHOOKS, receiptId, {
            processingStatus: 'FAILED',
            processedAt: instant(new Date()),
            error: message,
          });
        });
      } catch {
        // Receipt update failed too; the provider retries and reconciliation will catch it.
      }
      // 200: the receipt is durable, so retrying the same event would be a duplicate.
      res.status(200).json({ status: 'failed' });
    }
  },
);
