/**
 * Payment provider port and adapters (docs/adr/0009).
 *
 * A provider adapter only talks to the outside world: it never writes Firestore. The service
 * layer records every attempt, decides status transitions and writes the ledger.
 *
 * The mock adapter is for the emulator and dev only. It calls `assertNotProduction` in its
 * constructor and on every operation, so it can never be enabled in production even if a
 * provider id is misconfigured. It never simulates a successful production payment.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { defineSecret } from 'firebase-functions/params';
import {
  AppErrorCode,
  PaymentProviderId,
  type PaymentProviderId as ProviderId,
} from '@bus-it/shared';
import { assertNotProduction, isProduction } from '../../lib/config.js';
import { AppError } from '../../lib/errors.js';

/** What the provider needs to start a charge. Amounts are integer ngwee. */
export interface ChargeRequest {
  paymentReference: string;
  amountMinor: number;
  currency: 'ZMW';
  payerMsisdn: string;
  /** Shown to the payer where the provider supports it. */
  description: string;
  /**
   * Provider-side idempotency key (the payment reference). Adapters MUST send it so a retried
   * charge never produces a second prompt or debit.
   */
  idempotencyKey: string;
}

export interface ChargeResult {
  providerTransactionId: string | null;
  /** PENDING means "accepted, waiting for the payer or a webhook". */
  status: 'PENDING' | 'SUCCESSFUL' | 'FAILED';
  /** Customer-facing instruction, e.g. "Approve the prompt on your phone". */
  instruction: string | null;
  failureReason: string | null;
}

export interface ProviderStatusResult {
  status: 'PENDING' | 'SUCCESSFUL' | 'FAILED';
  providerTransactionId: string | null;
  /** Amount the provider says it collected. A success without it is not verified (H5). */
  amountMinor: number | null;
  /** ISO currency the provider reports; anything but ZMW is an exception. */
  currency: string | null;
  failureReason: string | null;
}

export interface RefundRequest {
  /** Our refund id: the provider idempotency key, so a retried refund never pays twice. */
  refundReference: string;
  paymentReference: string;
  providerTransactionId: string | null;
  amountMinor: number;
  reason: string;
}

export interface RefundResult {
  providerRefundId: string | null;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  failureReason: string | null;
}

export interface PaymentProvider {
  readonly id: ProviderId;
  /** True when the adapter is a mock; such payments are flagged `isMock` on the document. */
  readonly isMock: boolean;
  charge(request: ChargeRequest): Promise<ChargeResult>;
  status(
    paymentReference: string,
    providerTransactionId: string | null,
  ): Promise<ProviderStatusResult>;
  refund(request: RefundRequest): Promise<RefundResult>;
}

/**
 * Mock adapter. Deterministic and offline: it accepts a charge and leaves it PENDING until
 * `payments-mockCompletePayment` (dev only) drives the real webhook processor.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly id = PaymentProviderId.MOCK;
  readonly isMock = true;
  constructor() {
    assertNotProduction('Mock payment provider');
  }
  async charge(request: ChargeRequest): Promise<ChargeResult> {
    assertNotProduction('Mock payment provider');
    return {
      providerTransactionId: `MOCK-${request.paymentReference}`,
      status: 'PENDING',
      instruction: 'MOCK — not for production. Approve the simulated prompt to continue.',
      failureReason: null,
    };
  }
  async status(paymentReference: string): Promise<ProviderStatusResult> {
    assertNotProduction('Mock payment provider');
    return {
      status: 'PENDING',
      providerTransactionId: `MOCK-${paymentReference}`,
      amountMinor: null,
      currency: null,
      failureReason: null,
    };
  }
  async refund(request: RefundRequest): Promise<RefundResult> {
    assertNotProduction('Mock payment provider');
    return {
      providerRefundId: `MOCKREF-${request.refundReference}`,
      status: 'COMPLETED',
      failureReason: null,
    };
  }
}

/**
 * Resolves the adapter for a provider id. Real mobile-money adapters are not implemented yet:
 * they throw PAYMENT_PROVIDER_DISABLED rather than pretending to work.
 */
export function providerFor(id: ProviderId): PaymentProvider {
  if (id === PaymentProviderId.MOCK) return new MockPaymentProvider();
  if (id === PaymentProviderId.CASH_COUNTER) {
    throw new AppError(
      AppErrorCode.PAYMENT_PROVIDER_DISABLED,
      'Counter cash is recorded directly, not through a provider',
    );
  }
  throw new AppError(
    AppErrorCode.PAYMENT_PROVIDER_DISABLED,
    `Payment provider ${id} is not enabled`,
  );
}

/** Provider ids a client may initiate. Cash is recorded by the counter flow instead. */
export const INITIABLE_PROVIDERS: readonly ProviderId[] = [
  PaymentProviderId.MOCK,
  PaymentProviderId.AIRTEL_MONEY,
  PaymentProviderId.MTN_MOMO,
  PaymentProviderId.ZAMTEL_KWACHA,
  PaymentProviderId.CARD_GATEWAY,
];

/** True when the provider may be used in the current environment. */
export function isProviderAllowed(id: ProviderId): boolean {
  if (id === PaymentProviderId.MOCK) return !isProduction();
  return INITIABLE_PROVIDERS.includes(id);
}

// ------------------------------------------------------------------ webhook secrets

/**
 * HMAC secret of the MOCK provider's webhook (MOCK — not for production). Secret Manager only:
 * there is NO default. When it is unset the mock webhook fails closed (docs/adr/0021). Real
 * providers get their own `defineSecret` when their adapter lands.
 */
export const MOCK_WEBHOOK_SECRET = defineSecret('MOCK_WEBHOOK_SECRET');

/** Secrets the webhook function must bind (`secrets: [...]`). */
export const WEBHOOK_SECRETS = [MOCK_WEBHOOK_SECRET];

/** Resolves the webhook HMAC secret of a provider; null = provider has no webhook (fail closed). */
export function webhookSecretFor(id: ProviderId): string | null {
  if (id === PaymentProviderId.MOCK) {
    const value = MOCK_WEBHOOK_SECRET.value();
    return value ? value : null;
  }
  return null;
}

// ------------------------------------------------------------------ webhook signatures

/** Header carrying the HMAC of the raw body, e.g. `sha256=<hex>`. */
export const SIGNATURE_HEADER = 'x-signature';
export const TIMESTAMP_HEADER = 'x-timestamp';
/** Reject events older than this (replay window). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export function hmacHex(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** Constant-time comparison of the provided signature header against the expected HMAC. */
export function verifySignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!header) return false;
  const provided = header.startsWith('sha256=') ? header.slice('sha256='.length) : header;
  const expected = hmacHex(secret, rawBody);
  const a = Buffer.from(provided.toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** True when the timestamp header is within the tolerance window of `nowMs`. */
export function timestampWithinTolerance(
  header: string | undefined,
  nowMs: number,
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
): boolean {
  if (!header) return false;
  const seconds = Number(header);
  if (!Number.isFinite(seconds)) return false;
  return Math.abs(nowMs / 1000 - seconds) <= toleranceSeconds;
}

/** Doc id for the durable webhook receipt: one per provider event. */
export const webhookReceiptId = (provider: string, eventId: string): string =>
  `${provider}__${eventId}`;
