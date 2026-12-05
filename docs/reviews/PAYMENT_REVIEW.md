# Payment and money integrity review

- **Reviewer:** Payment Engineer (review only; no source, test, rules or config files changed)
- **Date:** 2026-12-05
- **Commit reviewed:** `1f90c73`, plus the uncommitted working tree (`docs/STATE.md`, `tests/rules/...`)
- **Scope:** `functions/src/modules/{payments,bookings,inventory,ticketing,reporting,parcels}`, `functions/src/lib/{idempotency,qr,runtime,config,audit,service-kit,store}.ts`, `packages/shared/src/{money,state-machines,callables}.ts` and the week 2/3/5/6 schemas.
- **Method:** I read the code line by line. I confirmed the most important findings by running the real services against the repo's in-memory store (`functions/test/helpers/memory.ts`), using a throwaway probe test kept outside the repo. Results from those probe runs are marked **[probe]**. Anything I could not confirm is marked **Plausible**, together with what would confirm it.
- **Baseline:** `npm test -w @bus-it/functions` passed: 18 files, 298 tests.

---

## 0. Fix status (Payment Engineer, 2026-12-05)

All Critical and High findings were addressed in the working tree on top of `cd6bf45` (uncommitted). Medium and Low findings are out of scope except where a fix covered them in passing (M2 for the touched paths: payment and refund statuses now change via `assertTransition`). Decisions and defaults: [ADR 0020](../adr/0020-payment-integrity-and-refunds.md), [ADR 0021](../adr/0021-environment-guard-and-secrets.md).

| Finding | Fix status      | What changed                                                                                                                                                                                                                                                                                                                                                                                                     | Tests                                                                                                                                                                   |
| ------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1      | Fixed           | All reads, including the commission rule, now happen before any write in the confirmation transaction.                                                                                                                                                                                                                                                                                                           | `functions/test/payment-fixes.test.ts` "C1 …"; emulator: `functions/test/integration/payments.integration.test.ts` (C1)                                                 |
| C2      | Fixed           | `mockCompletePayment` calls `assertNotProduction` (fail-closed guard, H10), is limited to platform staff, the initiator or the booking customer (others NOT_FOUND), and accepts only `provider = MOCK`. The webhook secret is `defineSecret('MOCK_WEBHOOK_SECRET')` with no default; unset → 404.                                                                                                                | `functions/test/payment-fixes.test.ts` "C2 …"; `functions/test/payment-guards.test.ts` "C2 the webhook has no default secret"                                           |
| C3      | Fixed           | Refund amount reserved on request (`refundReservedMinor`); cap re-checked at approval and completion; three-step approval with refund id as provider idempotency key (ADR 0020 §4).                                                                                                                                                                                                                              | `functions/test/payment-fixes.test.ts` "C3 …" (incl. `Promise.all` approvals); emulator: `functions/test/integration/payments.integration.test.ts` (parallel approvals) |
| H1      | Fixed           | Tenant/owner checks on every payment callable; other tenant → NOT_FOUND, wrong `targetOperatorId` → TENANT_MISMATCH; platform actions audited `crossTenant`.                                                                                                                                                                                                                                                     | `functions/test/payment-fixes.test.ts` "H1 …"                                                                                                                           |
| H2      | Fixed           | Verified successes are always recorded (SUCCESSFUL + GROSS_RECEIPT); unconfirmable ones become OPEN payment exceptions; FAILED → SUCCESSFUL allowed; one live payment per booking; charge failures leave INITIATED.                                                                                                                                                                                              | `functions/test/payment-fixes.test.ts` "H2 …"                                                                                                                           |
| H3      | Fixed           | Per-payment try/catch with an error count, oldest first, amount/currency passed through, unqueryable payments past expiry are expired.                                                                                                                                                                                                                                                                           | `functions/test/payment-fixes.test.ts` "H3 …"                                                                                                                           |
| H4      | Fixed           | Replays return the live payment; post-charge update only INITIATED → PENDING/FAILED via `assertTransition`; `paymentReference` is the provider idempotency key; at most one charge per `CHARGE_RETRY_AFTER_MS`.                                                                                                                                                                                                  | `functions/test/payment-fixes.test.ts` "H4 …"; emulator: `functions/test/integration/payments.integration.test.ts` (parallel replays)                                   |
| H5      | Fixed           | Amount and currency checked on webhook, status query and reconcile; mismatch → exception, no tickets; webhook refuses events for another provider's payment (`PROVIDER_MISMATCH`).                                                                                                                                                                                                                               | `functions/test/payment-fixes.test.ts` "H5 …"                                                                                                                           |
| H6      | Partially fixed | Done: refunds require a cancelled booking (policy), void tickets (REFUNDED), reverse fee/commission/net pro rata, provider PENDING → PROCESSING (not COMPLETED), cash refunds via `payments-payCashRefund` and `closeShift`. **Deferred:** a PROCESSING refund has no completion path yet (no provider refund-status poll); the mock never returns PENDING, so this needs the real provider's refund-status API. | `functions/test/payment-fixes.test.ts` "H6 …", "ledger reversal directions"                                                                                             |
| H7      | Fixed           | OPERATOR_NET always written; payable includes refunds and reversals; open and overlapping periods rejected; stale statements cannot be confirmed; `setCommissionRule` activates effective rules and sales resolve the rule effective at sale time.                                                                                                                                                               | `functions/test/payment-fixes.test.ts` "H7 …"; `functions/test/reporting.test.ts`                                                                                       |
| H8      | Fixed           | Cash parcels need an open shift and write a CASH_COUNTER payment, GROSS + parcel split and shift counters; mobile-money parcel success writes the split; minimum charge 1 ngwee; success on a cancelled parcel is an exception.                                                                                                                                                                                  | `functions/test/payment-fixes.test.ts` "H8 …"                                                                                                                           |
| H9      | Fixed           | REFUND creates a reserved refund request (returns its id); REBOOK books seats, issues signed tickets and writes the split in one transaction.                                                                                                                                                                                                                                                                    | `functions/test/payment-fixes.test.ts` "H9 …"                                                                                                                           |
| H10     | Fixed           | `resolveEnvironment` is pure and fails closed; `-prod` ids are always production; emulator flag only counts for empty/demo/allow-listed projects; `BUSIT_ENV` defaults to production (ADR 0021).                                                                                                                                                                                                                 | `functions/test/payment-guards.test.ts` "H10 …" (16 cases)                                                                                                              |
| H11     | Fixed           | QR secrets bound on every function that signs/verifies QR codes; webhook binds webhook + QR secrets. **Ops action:** create `MOCK_WEBHOOK_SECRET` in Secret Manager on both projects before the next deploy (any random value in prod).                                                                                                                                                                          | `functions/test/payment-guards.test.ts` "H11 …" (inspects `__endpoint.secretEnvironmentVariables`)                                                                      |

The tests target the pre-fix behaviour described in each finding. They were not re-run against the pre-fix commit: they use APIs and fixtures added by the fixes, such as `payCashRefund`, `seedOpenShift` and optimistic concurrency in the in-memory store. The in-memory store now retries a transaction whose reads changed, like Firestore does, so `Promise.all` races in unit tests are meaningful.

**Emulator integration tests:** executed. `payments.integration.test.ts` and the existing tenancy test both passed (2/2). They ran on a throwaway Firestore emulator with project `demo-busit-it`, port 8087, hub 4411 and logging 4511, using a config kept outside the repo.

---

## 1. Executive summary

**Is the money path safe for a mock-only pilot? No, not as it stands.** The foundations are sound: integer ngwee, server-side amounts, atomic confirmation, an append-only ledger, and HMAC with durable webhook dedup. Three problems block even a mock pilot:

1. **Online bookings cannot be confirmed for any operator that has an active commission rule (C1).** The confirmation transaction reads the commission rule after it has already written. Firestore rejects that, and so does the repo's own fake store [probe]. The seed data gives every operator an active rule (`tools/seed/src/generators/operators.ts:102`), so every online payment on seeded data stays `PENDING` and no ticket is issued. The existing unit tests miss this because no test exercises the success-with-booking path.
2. **A mock-only pilot lets any signed-in user confirm their own booking (C2).** `payments-mockCompletePayment` is open to any authenticated user and has no ownership check. The mock webhook secret also has a public default in the source code. This is acceptable for internal testing only. If real passengers use online booking on a mock deployment, every online ticket is free.
3. **Refunds can exceed the amount paid, and can be approved twice (C3) [probe].** The same flow also lets another operator refund your payment (H1) [probe].

**Must change before a real provider goes live** (in addition to the above):

- Verify amount, currency and provider on every webhook and status result (H5).
- Never drop a verified late success. Today a success that arrives after the payment is EXPIRED or FAILED, after the booking was cancelled, or on a second payment for the same booking is ignored or wedges the payment. Money is taken and nothing records it (H2) [probe].
- Make `reconcilePending` resilient to one failing payment (H3).
- Stop `initiatePayment` overwriting a SUCCESSFUL status with PENDING (H4) [probe].
- Make refund approval atomic and provider-safe (C3), cancel tickets on refund, and reverse commission (H6).
- Fix settlements: operators without a rule are paid 0, refunds are ignored, and overlapping periods double count (H7).
- Put parcel revenue in the ledger (H8).
- Make exception resolution actually move money and seats (H9).
- Make the production guard fail closed (H10).
- Bind secrets with `defineSecret` (H11).

Nearly all fixes are backend-only. The few that need UI work are flagged as **UI**.

---

## 2. Findings

Severity:

- **Critical:** money or tickets are wrong in normal use, or the flow is broken for the pilot.
- **High:** money is lost, duplicated or misreported in realistic scenarios, or a non-negotiable rule is violated in the money path.
- **Medium:** correctness or reporting defects with a narrower blast radius.
- **Low:** hygiene.

### Critical

#### C1. Confirmation reads after writes, so online bookings with a commission rule never confirm [probe]

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "C1 …"; emulator: `functions/test/integration/payments.integration.test.ts` (C1).

- **Where:** `functions/src/modules/payments/payment-service.ts:410-412`. The rule is read (`tx.get` on the commission rule) after the writes at 362, 381-395 and 398-408.
- **Scenario:** An operator has `activeCommissionRuleId` set (all seeded operators do). The customer creates a booking, so `commissionRuleId` is non-null (`bookings/service.ts:253`). The customer pays, and the webhook, `mockCompletePayment` or `getPaymentStatus` calls `applyVerifiedPaymentResult`. The transaction throws "read after write" (Firestore Admin SDK: "all reads must be executed before all writes"). The probe returned `Firestore rule violated: read after write` and the payment stayed `PENDING`.
- **Consequences:**
  - The webhook marks its receipt FAILED and returns 200, so the provider never retries (`webhook.ts:219-235`).
  - `reconcilePending` skips mock payments and would hit the same error for real ones.
  - Result: the customer is charged and gets no ticket and no exception record.
- **Fix:** Load the commission rule together with the trip and seats, before the first `tx.set`. Add a unit test for the success path with a rule; the memory store already enforces the rule.
- **UI:** none.

#### C2. In any mock deployment, any signed-in user can mark a payment successful

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "C2 …"; `functions/test/payment-guards.test.ts` "C2 the webhook has no default secret".

- **Where:**
  - `packages/shared/src/callables.ts:505-514`: `payments-mockCompletePayment` has `access: 'AUTHENTICATED'`.
  - `payment-service.ts:941-957`: no ownership or tenant check. `providerFor(MOCK)` is the only gate.
  - `webhook.ts:40-42`: `MOCK_WEBHOOK_SECRET ?? 'mock-webhook-secret'`, read from `process.env` rather than `defineSecret`.
  - The `paymentReference` is returned to the client (`payment-service.ts:118-127`).
- **Scenario:** In a deployed dev or staging environment (the only place mocks run), a customer creates a booking, calls `payments-initiatePayment` with provider MOCK, then calls `payments-mockCompletePayment {paymentId, outcome: SUCCESS}`. The booking is CONFIRMED and tickets are issued. Any user can do this for any payment id. Alternatively, anyone on the internet can POST a correctly signed body to `/payments/webhooks/mock`, using the default secret from the public repo and the reference the client already holds.
- **Severity:** Critical if the pilot runs online booking for real passengers on a mock deployment. If the pilot is internal or staff-only, treat it as High.
- **Fix:**
  - Restrict `mockCompletePayment` to the emulator (`isEmulator()`) or to a platform/tester permission. Add an ownership check.
  - Remove the default webhook secret and load it with `defineSecret`.
  - Do not expose the mock webhook route outside the emulator.
  - For a public pilot, sell online tickets only through a real provider, and use counter cash otherwise.
- **UI:** customer-web must not show a "simulate payment" control outside the emulator.

#### C3. Refunds can exceed the amount paid, and double approval refunds twice [probe]

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "C3 …" (incl. `Promise.all` approvals); emulator: `functions/test/integration/payments.integration.test.ts` (parallel approvals).

- **Where:**
  - `payment-service.ts:710-717`: the cap ignores refunds that are still REQUESTED.
  - `payment-service.ts:768-775`: the status check runs outside the transaction.
  - `payment-service.ts:807-813`: the provider refund is called before any reservation.
  - `payment-service.ts:821-877`: the completion transaction re-checks neither `current.status === REQUESTED` nor the cap.
  - `bookings/service.ts:806-830` (amount at 816): `cancelBooking` creates a full-balance refund without considering pending refunds.
- **Scenario A (sequential):** A K505.00 payment gets two full refund requests (with different idempotency keys, or cancel-with-refund plus a manual request). Both are approved. The probe ended with `refundedMinor: 101000` on `amountMinor: 50500`, status REFUNDED, and two REFUND ledger debits.
- **Scenario B (concurrent):** Two admins, or a double click, approve the same refund. Both pass the status check, both call `provider.refund`, and both commit. The result is two provider refunds, two ledger debits and a doubled `refundedMinor`.
- **Fix:**
  - Reserve the refund in a transaction first: REQUESTED to APPROVED/PROCESSING, with `payment.refundPendingMinor += amount`, re-checking status and `refunded + pending + amount <= paid`.
  - Call the provider outside the transaction with an idempotency reference (the refund id).
  - Complete in a second transaction that asserts the PROCESSING state.
  - Count REQUESTED refunds against the cap when requesting.
  - Make `decideRefund` key-idempotent.
- **UI:** the refund list should show PROCESSING and PENDING states (operator-web).

### High

#### H1. The payment service has no tenant checks, so cross-operator refunds work [probe]

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H1 …".

- **Where:** `payment-service.ts`:
  - `getPaymentStatus` 668-672: any holder of `PAYMENT_READ` can read any payment.
  - `requestRefund` 702.
  - `decideRefund` 768 and 805.
  - `resolvePaymentException` 889.
  - `initiatePayment` 504-511: no booking-owner or tenant check, so anyone can extend someone else's hold and attach payments to it.
  - `mockCompletePayment` 947.
  - `targetOperatorId` is accepted by the schemas (`week3.ts:52,59,65`) but never used. None of these audits sets `crossTenant`.
- **Scenario:** An OPERATOR_ADMIN of op2 calls `requestRefund` and then `decideRefund` on op1's payment id. The probe completed it: op1's payment became REFUNDED. This violates CLAUDE.md rule 2.
- **Fix:** Use `requireTenant(actor, input.targetOperatorId)` plus `getTenantDoc` (NOT_FOUND) in every function. Allow customers only for payments they initiated or bookings they own. Pass `crossTenant` to `audit()`.
- **UI:** none.

#### H2. Verified late or duplicate successes are dropped or wedge the payment (money taken, no record) [probe]

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H2 …".

- **Where:**
  - `payment-service.ts:207-212`: FAILED and EXPIRED are treated as terminal and the success is ignored. This contradicts `state-machines.ts:278-280`, which allows `EXPIRED → SUCCESSFUL` "routed to the late-payment exception".
  - `payment-service.ts:322-327` with `state-machines.ts:318-325`: `CANCELLED → PAYMENT_EXCEPTION` is not allowed, so it throws.
  - `payment-service.ts:364`: `CONFIRMED → CONFIRMED` throws.
  - `payment-service.ts:515-541`: `initiatePayment` lets the same PENDING_PAYMENT booking have several live payments.
  - `payment-service.ts:639-653`: any provider exception, including a timeout after the charge was accepted, marks the payment FAILED.
- **Scenarios** (all four ran in the probe):
  - **E.** The payment is EXPIRED by `reconcilePending` at 15 minutes, then a verified SUCCESS arrives. The payment stays EXPIRED and the booking stays PENDING_PAYMENT.
  - **G.** The customer cancels a PENDING_PAYMENT booking, then a SUCCESS arrives. The transaction throws `Invalid booking transition CANCELLED -> PAYMENT_EXCEPTION` and the payment stays PENDING.
  - **H.** The customer taps Pay twice (two keys gives two payments) and approves both prompts. The first confirms. The second throws `CONFIRMED -> CONFIRMED` and stays PENDING.
  - **Timeout.** The charge call times out but the provider accepted it. The payment is marked FAILED, and the later SUCCESS is ignored.
- **Outcome:** In every case the customer paid, there is no ledger entry, no PAYMENT_EXCEPTION and no refund route, because `requestRefund` requires SUCCESSFUL. With a real provider this is lost money and a support incident.
- **Fix:**
  - A verified success must always record the payment as SUCCESSFUL with a GROSS_RECEIPT. If the booking can no longer be confirmed (expired, cancelled, already confirmed by another payment, seats gone), flag an exception on the payment, e.g. `exceptionReason` on the payment or a separate `paymentExceptions` document, without forcing an illegal booking transition.
  - Allow `FAILED → SUCCESSFUL` for verified provider results.
  - Allow at most one live payment per booking: a uniqueness key `activePayment__{bookingId}`, or reuse the PENDING one.
- **UI:** the exception queue needs to show "paid after cancel / duplicate payment" (platform-admin).

#### H3. `reconcilePending` is blocked by a single failing payment and ignores amounts

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H3 …".

- **Where:** `functions/src/modules/payments/background.ts:54-116`. There is no try/catch per payment, the query has no ordering (`limit 50`), and `status.amountMinor` is never compared.
- **Scenario:** Any payment from H2 (G or H), or a counter mobile-money payment with provider MOCK, `isMock: false` and `providerFor` throwing in production (see M8), throws inside the loop. Every 2-minute run aborts at the same document, and the other pending payments behind it are never reconciled or expired.
- **Fix:**
  - Wrap each payment in its own try/catch, log the failure (redacted), and count it.
  - Order by `createdAt`.
  - Record poison payments in an exception or alert state.
  - Compare the provider's amount and currency before applying.
- **UI:** none.

#### H4. `initiatePayment` can regress SUCCESSFUL to PENDING, and a replay charges the payer again [probe]

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H4 …"; emulator: `functions/test/integration/payments.integration.test.ts` (parallel replays).

- **Where:**
  - `payment-service.ts:611-638`: after `provider.charge` it writes `status: PENDING` whenever the provider returned PENDING, whatever the current status.
  - On an idempotent replay, the stored `prepared` result is returned and `provider.charge` runs again.
- **Scenario:** A webhook confirms the payment before the post-charge update commits, or the client retries `initiatePayment` with the same key after success. The probe showed status SUCCESSFUL, then after the replay `PENDING`, with a second charge request (a second USSD/STK push). From then on `getPaymentStatus` and `reconcilePending` re-apply and hit `CONFIRMED -> CONFIRMED` (H2/H3).
- **Fix:**
  - Only move `INITIATED → PENDING`, via `assertTransition`.
  - On a replay (detected with `findCompleted`), return the current view without calling the provider.
  - Pass the payment reference as the provider idempotency key.
- **UI:** none.

#### H5. Webhooks and status queries never check amount, currency or provider

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H5 …".

- **Where:**
  - `webhook.ts:192-210`: `body.amountMinor` is stored in the receipt but not passed on, and there is no currency field.
  - `webhook.ts:155-160`: the payment is looked up by reference only, and the path provider is never compared with `payment.provider`.
  - `providers.ts` `ProviderStatusResult.amountMinor` is unused in `payment-service.ts:681-688` and `background.ts:76-84`.
- **Scenario:** The provider reports SUCCESS for K1.00 against a K505.00 booking (partial or misrouted payment), and the booking is confirmed with full tickets. In a non-production environment, a correctly signed _mock_ webhook can also confirm a payment created for a real provider id.
- **Fix:**
  - Require `amountMinor === payment.amountMinor`, `currency === 'ZMW'` and `provider === payment.provider`. On a mismatch, record SUCCESSFUL_MISMATCH or an exception with no tickets, and alert.
  - Give the adapter port a typed `parseWebhook()` that returns amount and currency.
- **UI:** none.

#### H6. Refunds leave tickets valid, ignore commission, and treat pending as completed

**Fix status:** Partially fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H6 …", "ledger reversal directions".

- **Where:**
  - `payment-service.ts:821-877` touches only the refund, the payment and one REFUND ledger debit. Tickets and the booking are unchanged, and there are no reversing PLATFORM_COMMISSION, OPERATOR_NET or BOOKING_FEE entries.
  - `payment-service.ts:814` checks only for `FAILED`, so a provider `PENDING` is recorded as COMPLETED.
  - `providers.ts:116-121` throws for `CASH_COUNTER`, so a cash sale can never be refunded through `decideRefund`.
- **Scenarios:**
  - A customer is fully refunded through `requestRefund` and `decideRefund` without a cancellation. The tickets stay ISSUED and boardable.
  - The settlement still pays the operator the full OPERATOR_NET, because netPayable ignores refunds (H7).
- **Fix:**
  - Refunding a booking payment cancels its tickets and releases its seats, or requires the booking to be CANCELLED first.
  - Write reversing entries (`reversesEntryId`) for commission and net, pro rata for partial refunds using `allocateProRata`, under the product owner's policy (Q2).
  - Model provider PENDING refunds as PROCESSING.
  - Add a counter cash refund path that is tied to the cashier shift.
- **UI:** counter cash refund flow (agent-web), and refund status display.

#### H7. Settlements: operators without a rule are paid 0, refunds are ignored, overlapping periods double count, and commission is never applied in-app

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H7 …"; `functions/test/reporting.test.ts`.

- **Where:**
  - `reporting/service.ts:448`: `netPayableMinor = totals.netMinor`, which is the OPERATOR_NET entries only.
  - `reporting/service.ts:59-60, 422-435`: the statement id is per exact `(from, to)` and there is no "settled" marker on ledger entries.
  - `payments/service.ts:276-336`: `setCommissionRule` never sets `operators.activeCommissionRuleId`. Only the seed and test fixtures set it (`bookings/service.ts:139`).
- **Scenarios:**
  - An operator is created in-app and a rule is set via `setCommissionRule`. Bookings get `commissionRuleId: null`, so no commission or OPERATOR_NET entries are written. The settlement netPayable is 0 even though GROSS_RECEIPT is K10,000.
  - Statements for 2026-01-01..01-31 and 2026-01-15..02-15 both include 15-31 January, and both can be CONFIRMED and paid.
  - A period ending today can be confirmed while sales continue.
- **Fix:**
  - Derive netPayable as gross − commission − fees − refunds + reversals, as a documented formula.
  - Activate the rule on create (or on `effectiveFrom`) inside the same transaction.
  - Reject overlapping periods: keep a per-operator settled-through date, or stamp `settlementId` on entries.
  - Only allow `periodEnd < today (Lusaka)`.
  - Snapshot the totals at confirm time.
- **UI:** the settlement period picker should prevent overlaps and open periods (platform-admin).

#### H8. Parcel revenue is outside the ledger and the cashier shift

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H8 …".

- **Where:**
  - `parcels/service.ts:198-202, 210`: a CASH parcel is set to `paymentStatus: PAID` with no payment document, no ledger entry and `cashierShiftId: null`.
  - `payment-service.ts:234-279`: the mobile-money parcel success branch writes no ledger entry.
  - `schemas/week5.ts:46`: `chargeMinor` is supplied by the agent and may be 0.
  - `payment-service.ts:237-244`: a success on a CANCELLED parcel marks it PAID with no exception.
- **Scenario:** An agent registers ten cash parcels at K50 each. The shift's expected cash excludes them (`payments/service.ts:184`), so the agent can keep K500 with zero variance. Parcel revenue never appears in settlements or dashboards. `parcelRevenueMinor` (`reporting/service.ts:135-137`) is always 0.
- **Fix:**
  - Create a payment document and ledger entries (GROSS_RECEIPT, PLATFORM_COMMISSION using `parcelPercentBp`/`parcelFixedFeeMinor`, OPERATOR_NET) for both cash and mobile money.
  - Require an open shift for cash parcels and increment `cashSalesMinor`.
  - Compute the charge server-side or bound it (Q7).
- **UI:** the parcel registration flow needs an open-shift prompt (agent-web).

#### H9. Resolving a payment exception does not move money, seats or tickets

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-fixes.test.ts` "H9 …".

- **Where:**
  - `payment-service.ts:883-937`. The REFUND resolution sets the booking to REFUNDED with no refund document, provider refund or ledger entry. REBOOK_SAME_SEATS/OTHER_SEATS set CONFIRMED with zero tickets, no seat writes and no ledger entries; `seatLabels` is ignored.
  - The exception path itself (313-353) writes no GROSS_RECEIPT.
- **Scenario:** A late payment ends up in PAYMENT_EXCEPTION. An admin resolves it as REFUND, so the booking shows REFUNDED but the customer is never refunded. Resolving as REBOOK confirms a booking with no tickets, and the receipt is never in the ledger.
- **Fix:**
  - Record GROSS_RECEIPT when the money arrives.
  - REFUND must create and run a refund through the C3 flow.
  - REBOOK must take the seats transactionally (with an availability check) and issue tickets and commission entries, exactly like confirmation.
- **UI:** the exception resolution screen needs seat selection (platform-admin).

#### H10. The production guard fails open (Plausible bypass)

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-guards.test.ts` "H10 …" (16 cases).

- **Where:** `functions/src/lib/config.ts:11-14` (the `BUSIT_ENV` default is `'local'`) and `config.ts:25-26` (`isEmulator()` is checked before the `-prod` project pattern).
- **Scenario:**
  - A production project not named `*-prod` is deployed without `BUSIT_ENV`. The environment resolves to `local`, so the mock provider, `mockCompletePayment` and the default mock webhook secret are all live. That makes C2 a production exposure.
  - **Plausible:** if `FUNCTIONS_EMULATOR=true` ever reaches a deployed function's environment (e.g. through `functions/.env.<project>`), every guard is bypassed. To confirm, check whether Firebase reserves this key for deployed functions.
- **Fix:**
  - Default to `production`.
  - Treat a function as deployed when `K_SERVICE` is set and the emulator flag is absent.
  - Allow mocks only for an explicit allowlist of dev project ids.
  - Add a startup assertion.
- **UI:** none.

#### H11. Secrets are not bound to the functions that use them (Plausible functional break)

**Fix status:** Fixed. See §0. Tests: `functions/test/payment-guards.test.ts` "H11 …" (inspects `__endpoint.secretEnvironmentVariables`).

- **Where:** `functions/src/lib/qr.ts:21-23` defines `QR_SIGNING_KEY` and `QR_KEY_ID` with `defineSecret`, but no function declares `secrets: [...]` (grep finds no `secrets:` option in use). `webhook.ts:41` reads the webhook secret from `process.env` (CLAUDE.md rule 12).
- **Scenario (Plausible):** When deployed, `QR_SIGNING_KEY.value()` is empty, so `signTicketToken` throws `QR_SIGNING_KEY is not configured` inside the confirmation transaction and no online booking is confirmed. To confirm, deploy to bus-it-dev and run a mock payment.
- **Fix:** Bind the secrets on `paymentsWebhook`, `initiatePayment`, `getPaymentStatus`, `mockCompletePayment`, `resolvePaymentException`, `reconcilePending` and the ticketing callables. Load the provider webhook secrets with `defineSecret` per provider.
- **UI:** none.

### Medium

#### M1. The hold extension extends only the booking, not the seats

- **Where:** `payment-service.ts:526-540`. Compare `inventory/service.ts:59-66` (availability uses the seat's `holdExpiresAt`) and `inventory/background.ts:55-62` (the sweeper uses `seatHolds.expiresAt`).
- **Scenario:** The hold expires at minute 10 and the customer initiates payment at minute 9. The booking says minute 14, but at minute 10 another customer can take the seats and the sweeper expires the booking. The payment then lands in an exception. "One extension" is not enforced either: every `initiatePayment` call extends again, up to the cap.
- **Fix:** Extend `seatHolds.expiresAt`, the seat `holdExpiresAt` and `extended: true` in the same transaction, once.

#### M2. Status changes bypass `assertTransition` (rule 7)

- **Where:**
  - Payment status is written directly at `payment-service.ts:216-222, 263-270, 314-321, 355-362, 627-652, 840-853` and `background.ts:106-110`.
  - The refund goes `SUCCESSFUL → REFUNDED` directly, but the table requires `REFUND_PENDING` (`state-machines.ts:282-284`).
  - Refund statuses have no transition table at all.
  - The parcel `REGISTERED → ACCEPTED` change at `payment-service.ts:241` is unchecked.
  - Settlement ISSUED → CONFIRMED (`reporting/service.ts:502`) has no table.
- **Fix:** Add `REFUND_TRANSITIONS` and `SETTLEMENT_TRANSITIONS`, and route every write through `assertTransition`.

#### M3. A webhook processing failure is never retried

- **Where:** `webhook.ts:140-152, 219-235`. The receipt is committed first, and failures return 200. A redelivery returns `duplicate`. Nothing reprocesses FAILED receipts, and mock payments are skipped by reconcile.
- **Fix:** Treat only PROCESSED or IGNORED receipts as duplicates and reprocess RECEIVED or FAILED ones. Alternatively, write the receipt and apply the result in one transaction. Return 5xx on transient errors. Add a sweeper or alert for FAILED receipts.

#### M4. The replay window is not authenticated

- **Where:** `webhook.ts:91-102`. `x-timestamp` is not covered by the HMAC, so a captured body can be replayed with a fresh timestamp. Only the `eventId` dedup protects against this.
- **Also:** the HMAC is computed over a UTF-8-decoded string, not the raw `Buffer` (`webhook.ts:90`, `providers.ts:151`).
- **Fix:** Sign `timestamp + '.' + rawBody` (or follow each provider's scheme) and HMAC the raw bytes.

#### M5. Dashboard and report figures are wrong or violate the output contract

- **Where:**
  - **Sign convention:** `sumLedger` (`reporting/service.ts:83-112`) returns negative commission and refunds (the test expects `-1_000`, `reporting.test.ts:148`). `platformDashboardOutput.commissionRevenueMinor` is a non-negative `amountMinor` (`week6.ts:93`). Outside production, `getPlatformDashboard` therefore throws INTERNAL "Output contract violation" (`with-auth.ts:134-139`) once any commission exists. In production it returns a negative figure.
  - `getSalesReport` (`reporting/service.ts:220, 237-246`): the `tripId` filter compares against `sourceId`, which is a paymentId. Commission is hard-coded to 0 and net is set equal to gross. `bookingReference` shows the booking id.
  - Revenue on the operator dashboard includes booking fees and ignores refunds. Platform `ticketsSold` counts bookings, not tickets.
- **Fix:** Document one sign convention: store positive magnitudes on statements and use `direction` only in the ledger. Fix the filters and compute commission from the ledger.
- **UI:** labels may need to change (operator-web, platform-admin).

#### M6. Ticket `amountPaidMinor` is inconsistent

- **Where:** Online tickets each carry the whole booking total (`payment-service.ts:377`, `booking.totalMinor`). Counter tickets carry the per-seat fare (`bookings/service.ts:536`).
- **Effect:** A 2-seat online booking prints K505.00 on each ticket.
- **Fix:** Use `allocateProRata` over the seats, including the fee.

#### M7. Commission versioning and the booking fee are partly ignored

- **Where:**
  - `effectiveFrom`/`effectiveTo` are never consulted. The rule comes from the operator's pointer (`bookings/service.ts:133-141`).
  - `exemptRouteIds`, `parcelPercentBp`, `parcelFixedFeeMinor` and `fixedFeeMinor` are unused.
  - An OPERATOR-borne booking fee is never charged to anyone (`bookings/service.ts:143-144` returns 0).
- **Fix:** Implement the rule chosen in Q1 and Q5. Resolve the rule by `effectiveFrom <= bookingTime < effectiveTo` and freeze it on the booking (this part already happens via `commissionRuleId`).

#### M8. Gaps in the counter flows

- **Where:**
  - `createCounterBooking` never checks `PAYMENT_CASH_ACCEPT` (`bookings/service.ts:304-600`).
  - Cash tickets get `qrToken: ''` (`bookings/service.ts:541`), so they cannot be scanned.
  - A counter mobile-money sale creates an INITIATED payment with `isMock: false` even when the provider is MOCK (`bookings/service.ts:465-490`, `isMock: false` at 483). Nothing ever charges it, `initiatePayment` then creates a second payment, and reconcile polls the orphan (H3).
  - Expected shift cash ignores cancellations and refunds of cash sales and cash parcels (`payments/service.ts:184`). `mobileMoneySalesMinor` is never incremented.
- **Fix:** Check the permission, sign the QR in the cash path, charge through the same `initiatePayment` path, and adjust the shift counters on cash refunds.

#### M9. Audit attribution for system and platform actions

- **Where:**
  - Webhook and reconcile audits run as role `PLATFORM_SUPER_ADMIN` with no `crossTenant` (`webhook.ts:194-202`, `background.ts:135-149`).
  - `generateSettlement`, `setCommissionRule` and `resolvePaymentException` do not set `crossTenant` when a platform user acts on a tenant.
- **Fix:** Use the `{system: 'payments-webhook'}` actor form that `buildAuditEntry` already supports, and pass `crossTenant`.

### Low

- **L1.** Zero amounts are accepted. `amountMinor` is `nonnegative` (`schemas/common.ts:53`), so a 0-ngwee refund or parcel charge passes, and `writeLedger` silently skips amounts ≤ 0 (`payment-service.ts:170`). Use a positive schema for charges and refunds.
- **L2.** `isProviderAllowed` (`providers.ts:137-140`) is unused. `initiatePayment` commits the payment and the hold extension before discovering that the provider is disabled (`payment-service.ts:502-611`).
- **L3.** Mock payments never expire, because reconcile skips `isMock` before checking expiry (`background.ts:69`). The `pendingPayments` count on the dashboard keeps growing in dev.
- **L4.** `mockCompletePayment` ignores `amountMinorOverride` and `delaySeconds` (`week3.ts:75-76`, `payment-service.ts:950-955`), so amount mismatch and delayed confirmation cannot be exercised in dev.
- **L5.** The same OPERATOR_ADMIN can request and approve a refund (no separation of duties).
- **L6.** `generateSettlement` reads the operator's whole ledger inside one transaction (`reporting/service.ts:431-435`). This will hit transaction limits at scale; query by `businessDate` range with an index.

---

## 3. Checklist results, briefly

| #   | Check                                                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Ticket only from verified confirmation or authorised cash | Yes in code paths: no client-supplied status is trusted. Exceptions: `mockCompletePayment` in non-production (C2), and REBOOK "confirms" without tickets (H9). The production guard fails open (H10).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2   | Webhooks                                                  | HMAC over the body: yes (decoded string, M4). Constant-time compare: yes. Replay window: unauthenticated (M4). Concurrent dedup: yes, through `create()`. Amount and currency: **no** (H5). Unknown reference: ignored with 200 (OK). Late payment after expiry or cancel: **dropped or wedged** (H2). SUCCESSFUL → FAILED is ignored (correct); FAILED → SUCCESSFUL is dropped (H2).                                                                                                                                                                                                                                                                                                                                                          |
| 3   | Idempotency and concurrency                               | Every money-moving `KEY` callable uses `runIdempotentTransaction` (`initiatePayment`, `requestRefund`, `createCounterBooking`, `openShift`, `createBooking`). Same key with a different payload gives `IDEMPOTENCY_KEY_REUSED` (`idempotency.ts:227-232`). A replay re-calls the provider (H4). Double initiate gives two live payments (H2). Double refund approval is possible (C3). Webhook vs reconcile vs status query cannot double-issue tickets or ledger entries, because the transaction re-reads the payment (good), but the initiate post-update can regress status (H4). Sweeper vs confirmation is serialised on the seat and booking documents (good). Read-after-write: C1. No side effects inside transactions (outbox used). |
| 4   | Money maths                                               | Integer only and no `toFixed`. Commission is half-up in the platform's favour, and the parts sum exactly. The booking fee is added for CUSTOMER-borne rules only. Refund caps fail (C3). Shift variance is signed `declared − expected` but incomplete (M8, H8). `sumLedger` sign convention: see M5. Overflow is bounded at 1e11 ngwee. Currency is always `'ZMW'`.                                                                                                                                                                                                                                                                                                                                                                           |
| 5   | Ledger and audit                                          | `create()` only: yes. No reversing entries exist yet (H6). Missing ledger entries: parcels (H8), exceptions (H9). Settlements are idempotent per period but overlaps double count (H7). Confirmed statements are immutable (good). Rule versioning is not effective-dated (M7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 6   | Tenancy                                                   | Shifts: good (`closeShift` owner or reconciler in the same tenant; `reconcileShift` through `getTenantDoc`). The payment service has no tenant checks (H1). Cross-tenant audit flags are missing (M9).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 7   | State machines                                            | Payments, refunds and settlements bypass `assertTransition` (M2). REFUNDED → SUCCESSFUL is not reachable: refunds only accept SUCCESSFUL, and terminal statuses short-circuit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 8   | Secrets and PII                                           | The QR key uses `defineSecret` but is not bound (H11). The webhook secret comes from `process.env` with a default (C2). Logs contain no msisdn or secrets, and audits are `redact`ed. There are no PAN, CVV or PIN fields in any schema or document type.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

---

## 4. What is done well

- Amounts always come from the booking or parcel document, never from the client. Integer-only money helpers use safe-integer checks.
- Commission parts sum exactly, and `allocateProRata` is available.
- Confirmation is a single transaction that re-reads the payment, checks seat ownership (`HELD` by this hold or `BOOKED` by this booking), issues tickets, books seats, writes the ledger, the outbox and the audit. This prevents double tickets under webhook/reconcile/status-query races.
- The ledger is written only with `tx.create()`. Settlements use deterministic ids, and a CONFIRMED statement cannot be regenerated.
- The webhook verifies the signature before parsing, uses constant-time comparison, and stores a durable receipt keyed by `provider__eventId`, so concurrent duplicate deliveries collapse.
- The mock adapter asserts not-production in its constructor and on every operation, real adapters throw `PAYMENT_PROVIDER_DISABLED` rather than pretending, and mock payments are flagged `isMock`.
- The idempotency helper hashes canonical JSON, detects key reuse, and commits the record in the business transaction.
- Shift close and reconcile enforce owner or tenant rules and the shift state machine.
- No PAN, CVV or PIN fields exist. Side effects go through the outbox.

---

## 5. Test gaps

**Unit tests** (vitest plus the memory store, no emulator). None of these exist today:

1. Successful confirmation of a booking with a commission rule. This would have caught C1. Assert the tickets, seats BOOKED, the booking CONFIRMED, and the ledger lines GROSS, FEE, COMMISSION and NET with exact sums.
2. Late success after EXPIRED or FAILED, after a CANCELLED booking, and on a second payment for a CONFIRMED booking (H2).
3. Seats lost leads to PAYMENT_EXCEPTION, with a GROSS_RECEIPT ledger entry and an outbox event.
4. Amount mismatch and currency mismatch in the webhook and the status result (H5). The brief requires amount-mismatch coverage.
5. Delayed confirmation: success after the hold extension or after the sweeper has run (M1). The brief requires delayed-confirmation coverage.
6. `initiatePayment` replay with the same key after success, with no second charge and no status regression (H4). Same key with a different payload for `initiatePayment` and `requestRefund`.
7. Refund cap across multiple REQUESTED refunds, partial refunds summing to the total, cancel-with-refund plus a manual refund (C3). Refunds cancel tickets and write reversing entries (H6).
8. Tenant isolation for `getPaymentStatus`, `requestRefund`, `decideRefund`, `resolvePaymentException` and `initiatePayment` (H1).
9. `resolvePaymentException` REFUND and REBOOK outcomes (H9).
10. `reconcilePending`: one failing payment does not block the rest; success and amount checks (H3).
11. Webhook handler: duplicate event id returns `duplicate`, unknown reference returns `ignored`, unhandled status, bad signature, stale timestamp, wrong provider. Only the pure helpers are tested today. Duplicate callbacks are required by the brief.
12. Settlements: an operator without a rule, refunds in the period, overlapping periods rejected, an open period rejected (H7). `getPlatformDashboard` output contract with commission present (M5).
13. Parcel cash and mobile-money ledger entries and the shift counter (H8).
14. Production guard: `BUSIT_ENV` unset or unknown on a deployed project, and `FUNCTIONS_EMULATOR` precedence (H10).

**Emulator integration tests** (Java required; real Firestore transaction semantics):

- Read-after-write in real Firestore (C1).
- Parallel `decideRefund` approvals (C3).
- Webhook racing `getPaymentStatus` and `reconcilePending` on one payment: exactly one ticket set and one ledger set.
- Two concurrent deliveries of the same event id: one is processed and one is a duplicate.
- Sweeper racing confirmation on the same hold.
- Two concurrent `initiatePayment` calls on one booking (H2).
- End-to-end webhook over HTTP with the raw body.
- Secrets binding (H11), on a deployed dev project rather than the emulator.

---

## 6. Questions for the product owner

1. **Booking fee:** who pays it (customer on top, or deducted from the operator)? Who keeps it? Is commission charged on the fare only, or on the fare plus fee? Today a CUSTOMER-borne fee is added to the total and kept implicitly by the platform. An OPERATOR-borne fee is never charged.
2. **Refund policy:** what are the cut-off times before departure? Is a partial refund allowed? Is the booking fee refundable? On refund, is the platform commission reversed, and who bears provider fees? Must a booking be cancelled before a refund?
3. **Cash refunds:** at the counter from the shift drawer, or by mobile money? Who approves them?
4. **Late payments** (after expiry, cancel or a duplicate payment): auto-refund, offer a rebook, or hold for manual review? Who resolves exceptions: the platform only (current permission) or the operator?
5. **Commission changes:** does a new rule apply from `effectiveFrom` for new bookings only? Should exempt routes be honoured in MVP 1?
6. **Settlements:** what cadence (daily, weekly or monthly)? Can periods ever overlap or be re-issued after confirmation? Should refunds issued after a period closes be deducted from the next statement?
7. **Parcel pricing:** is the charge entered by the agent (as today) or calculated from a tariff? Is a zero charge allowed? Do parcels carry commission (`parcelPercentBp`, `parcelFixedFeeMinor`)?
8. **Pilot exposure:** will real passengers use online booking during the mock-only pilot? If yes, C2 must be closed, or online sales disabled, before launch.
9. **Separation of duties:** may the same person request and approve a refund?
10. **Child fares:** `isChild` is captured but always priced at the full fare. Is that intended for MVP 1?

### Findings that need a UI change (app development is paused)

The backend changes keep the API backward compatible: inputs are unchanged except for the new callable `payments-payCashRefund`, and all new document fields are optional. The UI changes below are still required.

| Finding | App(s)                       | Change                                                                                                                                                                                   |
| ------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2      | customer-web                 | Hide the "simulate payment" control outside the emulator (the backend now refuses it in production and for non-owners)                                                                   |
| C3, H6  | operator-web                 | Show refund states APPROVED (in flight), PROCESSING and FAILED; a repeat approve on APPROVED is a no-op for 2 min                                                                        |
| H2, H5  | platform-admin               | Exception queue: payments with `exceptionStatus == OPEN` and their `exceptionReason` (SEATS_LOST, NOT_PAYABLE, DUPLICATE_PAYMENT, AMOUNT_MISMATCH, AMOUNT_UNVERIFIED, CURRENCY_MISMATCH) |
| H6      | operator-web                 | "Refund" on a confirmed booking must cancel first (`bookings-cancelBooking` with `requestRefund`); a direct request now returns INVALID_STATE_TRANSITION                                 |
| H6      | agent-web                    | Counter cash refund payout (`payments-payCashRefund`), drawer-short error, refund status display; shift close shows cash refunds                                                         |
| H7      | platform-admin               | Settlement period picker: only closed periods, no overlaps; handle "stale statement, regenerate" on confirm                                                                              |
| H8      | agent-web                    | Open-shift prompt before cash parcel registration; charge must be at least K0.01                                                                                                         |
| H9      | platform-admin               | Seat selection when rebooking an exception; REFUND resolution now returns a refund id to approve                                                                                         |
| M5      | operator-web, platform-admin | Report and dashboard labels                                                                                                                                                              |

All other fixes are backend-only.

### Defaults chosen for the open questions (ADR 0020)

| Question                | Default (fail closed)                                                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q2 refund policy        | A refund requires the booking to be cancelled first (`REFUND_REQUIRES_CANCELLED_BOOKING`). Partial refunds are allowed up to the amount received. Fee and commission are reversed pro rata (`REFUND_REVERSES_SPLIT_PRO_RATA`). No cut-off times are enforced yet. |
| Q3 cash refunds         | Paid from the paying cashier's open shift drawer (`payment:cash.accept`) after approval (`refund:approve`). The drawer must hold the cash.                                                                                                                        |
| Q4 late payments        | Recorded and held as an OPEN exception for a human decision. Never auto-refunded or auto-confirmed. Resolution stays platform-only.                                                                                                                               |
| Q5 commission changes   | The rule effective at sale time applies. Future-dated rules activate on their date. Exempt routes are not honoured yet.                                                                                                                                           |
| Q6 settlements          | Closed periods only, no overlaps. Refunds after a period fall into the next one. Confirmation refuses stale statements.                                                                                                                                           |
| Q7 parcel pricing       | Entered by the agent, minimum 1 ngwee. Parcel commission terms apply.                                                                                                                                                                                             |
| Q8 pilot exposure       | Mock completion refused in production and for non-owners.                                                                                                                                                                                                         |
| Q9 separation of duties | Not enforced (both actions audited).                                                                                                                                                                                                                              |
