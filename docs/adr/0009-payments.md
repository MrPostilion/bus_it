# ADR 0009: Payment provider abstraction, webhooks, idempotency

**Status:** Accepted

## Decision

- `PaymentProvider` interface in `functions/src/modules/payments/providers/`: `initiate`, `queryStatus`, `refund`, `verifyWebhook`, `parseWebhook`. Adapters: `MockProvider` (now), Airtel Money, MTN MoMo, Zamtel Kwacha, card gateway (when specs/credentials arrive). Cash at authorised counters is not a provider: it is confirmed by the counter-sale transaction with an open cashier shift.
- **Mock guard:** `MockProvider` calls `assertNotProduction()` in its constructor and on every method; the provider registry excludes it when `currentEnvironment() === 'production'` (`BUSIT_ENV=production` or project id ending `-prod`; unknown env values fail closed as production). `payments-mockCompletePayment` is `devOnly` and rejects in production. Mock payments are flagged `isMock: true`.
- **References:** each payment has a unique `paymentReference` (uniqueness doc) sent to the provider.
- **Idempotency:** KEY-idempotent callables (initiate payment, holds, bookings, parcels, refunds) take a client UUID `idempotencyKey`; the `idempotencyKeys` record (sha256(uid|scope|key)) is claimed and completed in the same transaction as the business write; same key + different body = IDEMPOTENCY_KEY_REUSED. TTL 24 h.
- **Webhooks:** `POST /v1/payments/webhooks/{provider}` (`payments-webhook`, `onRequest`). Verify HMAC-SHA256 over the raw body with the provider secret (`defineSecret`), constant-time compare, reject timestamps older than 5 min (WEBHOOK_REPLAYED). Then `create()` `paymentWebhooks/{provider}__{eventId}` — if it exists, respond 200 "duplicate" and stop. Process in a transaction: amount and currency must equal the payment (else mark exception, no ticket), apply the transition table, confirm booking/parcel, issue tickets, write ledger and outbox. Always 200 after durable receipt so providers stop retrying; failures are retried by the reconciliation job.
- **Never trust the client:** tickets are issued only from a verified webhook, a server-to-server status query, or an authorised counter cash sale. Client "success" screens poll `payments-getPaymentStatus`.
- **Reconciliation:** scheduled `payments-reconcilePending` queries providers for PENDING payments older than 2 min and expires those past `expiresAt`.
- Late success (after hold expiry): payment SUCCESSFUL, booking PAYMENT_EXCEPTION, refund workflow (REFUND_PENDING → REFUNDED) unless staff rebook.
- No PAN/CVV/PIN ever touches our systems; card payments use hosted pages.

## Consequences

- Live providers need specs, sandbox credentials and approvals (brief: risk). Until then everything runs on the mock, which is never production-ready.
