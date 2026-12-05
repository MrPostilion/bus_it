/**
 * `payments-webhook` HTTP endpoint (docs/adr/0009, docs/adr/0020, docs/API_SPECIFICATION.md §3).
 *
 * POST /v1/payments/webhooks/{provider}
 *
 * Order of operations matters:
 *  1. resolve the provider adapter (unknown/disabled → 404, mock only outside production)
 *  2. resolve the provider's webhook secret from Secret Manager; none → 404 (fail closed, there
 *     is no default secret)
 *  3. verify the HMAC over the RAW body in constant time and the timestamp window
 *  4. store a durable receipt keyed by provider event id (`create()` → duplicate detection)
 *  5. check the payment belongs to the path's provider, then process transactionally through
 *     the same verified-result path as the status query, passing the reported amount and
 *     currency (a mismatch becomes a payment exception, never a ticket)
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
  type PaymentDoc,
  type PaymentWebhookDoc,
} from '@bus-it/shared';
import { REGION } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { resolveCorrelationId } from '../../lib/correlation.js';
import { QR_SECRETS } from '../../lib/qr.js';
import { instant } from '../../lib/store.js';
import { defaultDeps, type Deps, type ServiceCtx } from '../../lib/service-kit.js';
import { applyVerifiedPaymentResult } from './payment-service.js';
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  WEBHOOK_SECRETS,
  providerFor,
  timestampWithinTolerance,
  verifySignature,
  webhookReceiptId,
  webhookSecretFor,
} from './providers.js';

interface WebhookBody {
  eventId?: unknown;
  paymentReference?: unknown;
  status?: unknown;
  providerTransactionId?: unknown;
  amountMinor?: unknown;
  currency?: unknown;
  failureReason?: unknown;
}

const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const asNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export interface WebhookRequest {
  method: string;
  path: string;
  rawBody: Buffer | string;
  header: (name: string) => string | undefined;
}

export interface WebhookResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface WebhookDeps {
  deps: Deps;
  nowMs: number;
  log: Logger;
  correlationId: string;
  /** Provider webhook secret, null when the provider has none (fail closed). */
  secretFor: (provider: PaymentProviderId) => string | null;
}

/** Pure webhook processor over injected deps (unit-tested; the HTTP wrapper is below). */
export async function processWebhook(
  req: WebhookRequest,
  w: WebhookDeps,
): Promise<WebhookResponse> {
  const { deps, log, correlationId } = w;
  if (req.method !== 'POST') return { status: 405, body: { error: 'METHOD_NOT_ALLOWED' } };

  const providerId = String(req.path.split('/').pop() ?? '').toUpperCase();
  if (!(providerId in PaymentProviderId)) {
    return { status: 404, body: { error: 'UNKNOWN_PROVIDER' } };
  }
  const provider = providerId as PaymentProviderId;

  try {
    providerFor(provider);
  } catch {
    return { status: 404, body: { error: 'PROVIDER_DISABLED' } };
  }

  // C2: the secret comes only from Secret Manager; an unset secret disables the route.
  const secret = w.secretFor(provider);
  if (!secret) {
    log.warn('webhook secret not configured; refusing', { provider });
    return { status: 404, body: { error: 'PROVIDER_DISABLED' } };
  }

  // Raw body is required for the HMAC: never re-serialise the parsed JSON.
  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : req.rawBody.toString('utf8');
  if (!verifySignature(secret, rawBody, req.header(SIGNATURE_HEADER))) {
    log.warn('webhook signature invalid', { provider });
    return { status: 401, body: { error: AppErrorCode.WEBHOOK_SIGNATURE_INVALID } };
  }
  if (!timestampWithinTolerance(req.header(TIMESTAMP_HEADER), w.nowMs)) {
    log.warn('webhook replay window exceeded', { provider });
    return { status: 409, body: { error: AppErrorCode.WEBHOOK_REPLAYED } };
  }

  let body: WebhookBody;
  try {
    body = JSON.parse(rawBody) as WebhookBody;
  } catch {
    return { status: 400, body: { error: 'MALFORMED_BODY' } };
  }
  const eventId = asString(body.eventId);
  const paymentReference = asString(body.paymentReference);
  if (!eventId || !paymentReference) return { status: 400, body: { error: 'MALFORMED_BODY' } };

  const now = instant(new Date(w.nowMs));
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
      currency: asString(body.currency),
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
    return { status: 200, body: { status: 'duplicate' } };
  }

  const finish = async (
    processingStatus: PaymentWebhookDoc['processingStatus'],
    error: string | null,
  ): Promise<void> => {
    await deps.store.runTransaction(async (tx) => {
      tx.update(Collections.PAYMENT_WEBHOOKS, receiptId, {
        processingStatus,
        processedAt: instant(new Date(w.nowMs)),
        error,
      });
    });
  };

  try {
    const found = (
      await deps.store.query<PaymentDoc>(
        Collections.PAYMENTS,
        [{ field: 'paymentReference', op: '==', value: paymentReference }],
        1,
      )
    )[0];
    if (!found) {
      await finish('IGNORED', 'PAYMENT_NOT_FOUND');
      return { status: 200, body: { status: 'ignored' } };
    }
    // H5: an event on one provider's route can never settle another provider's payment.
    if (found.provider !== provider) {
      log.warn('webhook provider mismatch', { provider, paymentId: found.id });
      await finish('IGNORED', 'PROVIDER_MISMATCH');
      return { status: 200, body: { status: 'ignored' } };
    }

    const status = asString(body.status);
    const outcome =
      status === 'SUCCESSFUL' || status === 'SUCCESS'
        ? 'SUCCESSFUL'
        : status === 'FAILED'
          ? 'FAILED'
          : null;
    if (!outcome) {
      await finish('IGNORED', 'UNHANDLED_STATUS');
      return { status: 200, body: { status: 'ignored' } };
    }

    const ctx: ServiceCtx = {
      actor: {
        uid: 'system:webhook',
        role: 'PLATFORM_SUPER_ADMIN',
        operatorId: null,
        permissions: new Set(),
        isPlatform: true,
        mfaVerified: false,
        verifiedPhone: null,
      },
      audit: { correlationId, appCheckVerified: true, log },
    };
    await applyVerifiedPaymentResult(deps, ctx, found.id, {
      status: outcome,
      providerTransactionId: asString(body.providerTransactionId),
      failureReason: asString(body.failureReason),
      via: 'WEBHOOK',
      amountMinor: asNumber(body.amountMinor),
      currency: asString(body.currency),
    });

    await finish('PROCESSED', null);
    return { status: 200, body: { status: 'processed' } };
  } catch (err) {
    const message = err instanceof AppError ? err.code : 'PROCESSING_FAILED';
    log.error('webhook processing failed', { provider, receiptId, message });
    try {
      await finish('FAILED', message);
    } catch {
      // Receipt update failed too; reconciliation will catch it.
    }
    // 200: the receipt is durable, so retrying the same event would be a duplicate.
    return { status: 200, body: { status: 'failed' } };
  }
}

export const paymentsWebhook = onRequest(
  {
    region: REGION,
    cors: false,
    invoker: 'public',
    // H11: webhook HMAC secret(s) + QR signing key (confirmation issues signed tickets).
    secrets: [...WEBHOOK_SECRETS, ...QR_SECRETS],
  },
  async (req, res) => {
    const correlationId = resolveCorrelationId(req.headers as Record<string, string | undefined>);
    res.set('x-correlation-id', correlationId);
    const log = createLogger({ correlationId, callable: 'payments-webhook' });
    const out = await processWebhook(
      {
        method: req.method,
        path: req.path,
        rawBody: req.rawBody,
        header: (name) => req.get(name),
      },
      { deps: defaultDeps(), nowMs: Date.now(), log, correlationId, secretFor: webhookSecretFor },
    );
    res.status(out.status).json(out.body);
  },
);
