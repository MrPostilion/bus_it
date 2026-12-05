# ADR 0020: Payment integrity, exceptions, refund reservations and settlement rules

**Status:** Accepted (pilot defaults; each one is a placeholder for an open product decision)

Extends ADR 0007 (money and ledger) and ADR 0009 (payments). Does not change them: the ledger stays append-only and integer-ngwee, and providers stay behind the adapter interface.

## Context

The payment review (`docs/reviews/PAYMENT_REVIEW.md`, findings C1–C3 and H1–H9) found that:

- verified provider successes could be dropped (late, duplicate or mismatched payments)
- refunds could exceed the amount paid or be paid twice
- refunds left tickets valid and kept the commission
- settlements paid operators without a rule nothing
- parcel revenue was outside the ledger
- resolving an exception moved no money or seats

Several fixes depend on product decisions that are still open (review §6). The rule for this work: fail closed, never lose track of money, and never auto-refund without an authorised decision.

## Decision

1. **A verified success is always recorded.** When a provider reports success for a payment, the payment becomes SUCCESSFUL and a GROSS_RECEIPT is written, provided the amount is present and the currency is ZMW. If the booking or parcel can no longer be confirmed, the payment carries `exceptionReason` (SEATS_LOST, NOT_PAYABLE, DUPLICATE_PAYMENT or AMOUNT_MISMATCH) and `exceptionStatus OPEN`, and a `PAYMENT_EXCEPTION` outbox event is emitted. A booking cannot be confirmed when it is cancelled or expired, when the payment has been superseded, or when its seats are lost. FAILED → SUCCESSFUL is added to `PAYMENT_TRANSITIONS`. A success without an amount or in another currency changes nothing except that it records an exception (AMOUNT_UNVERIFIED or CURRENCY_MISMATCH).
2. **Amount verification.** Tickets are issued only when the amount received equals the amount expected. Any other amount sets the booking to PAYMENT_EXCEPTION. The refund cap is the amount received (`receivedAmountMinor`).
3. **One live payment per booking or parcel.** `bookings.paymentId` and `parcels.paymentId` point at the live payment. A repeat `initiatePayment` call returns that payment instead of creating another. The charge runs outside the transaction, with `paymentReference` as the provider idempotency key. After the charge, only INITIATED → PENDING/FAILED is applied, so a webhook result is never overwritten. If the charge throws, the payment stays INITIATED.
4. **Refund reservation.** Requesting a refund reserves its amount on the payment (`refundReservedMinor`). The check `refunded + reserved + amount ≤ received` is made on request, and again at approval and at completion. Approval has three steps: (1) REQUESTED → APPROVED in a transaction; (2) the provider call, with the refund id as its idempotency key; (3) APPROVED → COMPLETED, PROCESSING or FAILED. A concurrent approval therefore pays out once. A crash between steps 2 and 3 leaves the refund APPROVED with the amount still reserved, and a repeat approval retries after `REFUND_RETRY_AFTER_MS`. Refund statuses follow `REFUND_TRANSITIONS`.
5. **Refund effects.** A completed refund marks the booking and its tickets REFUNDED (or the parcel REFUNDED) and resolves an open payment exception. It also writes REFUND DEBIT plus pro-rata reversals of the booking fee, commission and operator net. The reversals are computed on the cumulative refunded amount (`lib/ledger.ts`). A provider PENDING result leaves the refund PROCESSING, with no ledger entries and the amount still reserved. Cash refunds stop at APPROVED and are paid from a cashier drawer with `payments-payCashRefund`. The drawer must hold the cash, and `closeShift` subtracts `cashRefundsMinor`.
6. **Exception resolution.** REFUND creates a reserved REQUESTED refund for approval. REBOOK requires a full payment and no refunds. It books available seats, issues signed tickets and writes the revenue split, all in one transaction.
7. **Revenue split.** OPERATOR_NET is written for every confirmed sale, even when the operator has no commission rule. Parcels (cash and mobile money) write GROSS + split using the parcel commission terms. Cash parcels require an open shift and update its counters. A sale uses the commission rule effective at that moment. `setCommissionRule` sets `activeCommissionRuleId` when the rule takes effect.
8. **Settlements.** `netPayable = gross − booking fees − commission (net of reversals) − refunds − provider fees`, all from the ledger. A period must end before today (Africa/Lusaka) and may not overlap an ISSUED or CONFIRMED statement. Confirmation recomputes the totals and refuses a stale statement.
9. **Tenancy.** Every payment callable checks the document's operator. Another tenant's documents return NOT_FOUND, and a mismatching `targetOperatorId` returns TENANT_MISMATCH. Platform actions are audited with `crossTenant: true`.

### Pilot defaults (`functions/src/modules/payments/policy.ts`)

| Constant                            | Default | Open question (review §6)                                                   |
| ----------------------------------- | ------- | --------------------------------------------------------------------------- |
| `REFUND_REQUIRES_CANCELLED_BOOKING` | `true`  | Q2: a payment that backs live tickets is refunded only after cancellation   |
| `REFUND_REVERSES_SPLIT_PRO_RATA`    | `true`  | Q2: fee and commission are reversed in proportion to the refund             |
| (not configurable)                  | —       | Q4: late/duplicate/mismatched payments are held for a human; no auto-refund |
| `REFUND_RETRY_AFTER_MS`             | 2 min   | Retry window for an approved refund whose provider call did not return      |
| `CHARGE_RETRY_AFTER_MS`             | 60 s    | No second USSD/STK prompt within the window                                 |
| `PARCEL_MIN_CHARGE_MINOR`           | 1       | Q7: zero-charge parcels are refused                                         |
| `SETTLEMENT_REJECT_OPEN_PERIODS`    | `true`  | Q6: only closed periods are settled                                         |
| `SETTLEMENT_REJECT_OVERLAPS`        | `true`  | Q6: no overlapping statements; late refunds fall into the next period       |

Other defaults:

- **Q3, cash refunds:** paid from the drawer of the cashier who pays out. Approval needs `refund:approve`, and payout needs `payment:cash.accept` and an open shift.
- **Q9, separation of duties:** not enforced. The same user may request and approve a refund, and both actions are audited.

## Consequences

- Payments gain optional fields (`refundReservedMinor`, `receivedAmountMinor`, `exceptionReason`, `exceptionStatus`, `chargeRequestedAt`). Refunds gain `cashierShiftId`, and cashier shifts gain `cashRefundsMinor`. Existing documents remain valid.
- New callable `payments-payCashRefund`. `resolvePaymentException` with REFUND now returns the refund id.
- Open exceptions need an operations queue in the UI (platform-admin). Until it exists they can be found by querying `payments` for `exceptionStatus == OPEN`.
- PROCESSING refunds are not yet polled for their provider status, so they complete only when a later approval call or a manual action completes them. This is acceptable while only the mock provider exists. A provider refund-status poll must be added before a real provider goes live.
- Changing any default means changing the constant, this table and the tests together.
