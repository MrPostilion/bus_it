/**
 * H10 environment guard, H11 secret binding and C2 webhook secret (docs/reviews/PAYMENT_REVIEW.md).
 */
import { describe, expect, it } from 'vitest';

process.env.FUNCTIONS_EMULATOR = 'true';
import { PaymentProviderId } from '@bus-it/shared';
import { resolveEnvironment, type EnvironmentFacts } from '../src/lib/config.js';
import { processWebhook } from '../src/modules/payments/webhook.js';
import { hmacHex, webhookSecretFor } from '../src/modules/payments/providers.js';
import { createLogger } from '../src/lib/logger.js';
import { makeEnv } from './helpers/memory.js';
import * as payments from '../src/modules/payments/handlers.js';
import * as boarding from '../src/modules/boarding/handlers.js';
import * as parcels from '../src/modules/parcels/handlers.js';
import { paymentsWebhook } from '../src/modules/payments/webhook.js';
import { reconcilePending } from '../src/modules/payments/background.js';

const f = (over: Partial<EnvironmentFacts>): EnvironmentFacts => ({
  emulatorFlag: false,
  projectId: '',
  busitEnv: undefined,
  ...over,
});

describe('H10 resolveEnvironment fails closed', () => {
  it.each<[string, Partial<EnvironmentFacts>, string]>([
    ['prod project', { projectId: 'busit-zm-prod' }, 'production'],
    [
      'prod project + emulator flag',
      { projectId: 'busit-zm-prod', emulatorFlag: true },
      'production',
    ],
    [
      'prod project + emulator flag + BUSIT_ENV=local',
      { projectId: 'busit-zm-prod', emulatorFlag: true, busitEnv: 'local' },
      'production',
    ],
    ['any *-production id', { projectId: 'acme-production', busitEnv: 'dev' }, 'production'],
    ['dev project', { projectId: 'busit-zm-dev' }, 'dev'],
    ['legacy dev project', { projectId: 'bus-it-dev' }, 'dev'],
    ['dev project declared staging', { projectId: 'busit-zm-dev', busitEnv: 'staging' }, 'staging'],
    [
      'dev project declared production',
      { projectId: 'busit-zm-dev', busitEnv: 'production' },
      'production',
    ],
    ['dev project + emulator', { projectId: 'busit-zm-dev', emulatorFlag: true }, 'local'],
    ['demo project + emulator', { projectId: 'demo-busit', emulatorFlag: true }, 'local'],
    ['no project + emulator (unit tests)', { emulatorFlag: true }, 'local'],
    ['unknown project', { projectId: 'someone-else' }, 'production'],
    [
      'unknown project + emulator flag',
      { projectId: 'someone-else', emulatorFlag: true },
      'production',
    ],
    [
      'unknown project + BUSIT_ENV=dev',
      { projectId: 'someone-else', busitEnv: 'dev' },
      'production',
    ],
    ['nothing set', {}, 'production'],
    ['unknown BUSIT_ENV value', { projectId: 'busit-zm-dev', busitEnv: 'qa' }, 'production'],
  ])('H10: %s -> %s', (_name, over, expected) => {
    expect(resolveEnvironment(f(over))).toBe(expected);
  });
});

// ------------------------------------------------------------------ H11

type WithEndpoint = { __endpoint?: { secretEnvironmentVariables?: { key: string }[] } };
const secretsOf = (fn: unknown): string[] =>
  ((fn as WithEndpoint).__endpoint?.secretEnvironmentVariables ?? []).map((s) => s.key).sort();

describe('H11 functions that sign or verify QR codes bind the QR secrets', () => {
  const qr = ['QR_KEY_ID', 'QR_SIGNING_KEY'];
  it.each<[string, unknown]>([
    ['payments-getPaymentStatus', payments.getPaymentStatus],
    ['payments-resolvePaymentException', payments.resolvePaymentException],
    ['payments-mockCompletePayment', payments.mockCompletePayment],
    ['boarding-validateScan', boarding.validateScan],
    ['boarding-downloadOfflineManifest', boarding.downloadOfflineManifest],
    ['parcels-registerParcel', parcels.registerParcel],
    ['payments-reconcilePending', reconcilePending],
  ])('H11: %s', (_name, fn) => {
    expect(secretsOf(fn)).toEqual(expect.arrayContaining(qr));
  });

  it('H11: the webhook binds the webhook secret and the QR secrets', () => {
    expect(secretsOf(paymentsWebhook)).toEqual(['MOCK_WEBHOOK_SECRET', ...qr].sort());
  });
});

// ------------------------------------------------------------------ C2 webhook secret

describe('C2 the webhook has no default secret', () => {
  const body = JSON.stringify({ eventId: 'e1', paymentReference: 'PAY1', status: 'SUCCESSFUL' });
  const request = (secret: string) => ({
    method: 'POST',
    path: '/v1/payments/webhooks/mock',
    rawBody: body,
    header: (name: string) =>
      name === 'x-signature'
        ? hmacHex(secret, body)
        : name === 'x-timestamp'
          ? String(Math.floor(Date.now() / 1000))
          : undefined,
  });
  const deps = (secret: string | null) => ({
    deps: makeEnv().deps,
    nowMs: Date.now(),
    log: createLogger({ correlationId: 'c' }),
    correlationId: 'c',
    secretFor: () => secret,
  });

  it('C2: the public old default secret is rejected when no secret is configured', async () => {
    const out = await processWebhook(request('mock-webhook-secret'), deps(null));
    expect(out.status).toBe(404);
    expect(out.body).toEqual({ error: 'PROVIDER_DISABLED' });
  });

  it('C2: webhookSecretFor returns null, not a default, when the secret is unset', () => {
    delete process.env.MOCK_WEBHOOK_SECRET;
    expect(webhookSecretFor(PaymentProviderId.MOCK)).toBeNull();
  });

  it('C2: a correctly signed event with the configured secret is accepted', async () => {
    const out = await processWebhook(request('s3cret'), deps('s3cret'));
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ status: 'ignored' }); // unknown payment reference
  });
});
