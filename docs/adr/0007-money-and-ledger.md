# ADR 0007: Money in ngwee; append-only ledger

**Status:** Accepted

## Decision

- All amounts are integer minor units (ngwee) in fields named `*Minor`; currency `ZMW`. No floats anywhere in money paths. Helpers in `packages/shared/src/money.ts` (`toMinor`, `formatZmw`, `applyBasisPoints`, `calculateCommission`, `allocateProRata`).
- Commission percentages are basis points (300 = 3 %), rounded half-up to the ngwee. Brief example: K250.00 at 3 % = K7.50 platform, K242.50 operator.
- **Ledger:** `ledgerEntries` is append-only (create-only, never updated or deleted; rules deny all client access). A successful payment writes in the same transaction: GROSS_RECEIPT, PLATFORM_COMMISSION, BOOKING_FEE (if any), OPERATOR_NET, and PROVIDER_FEE when known. Refunds write REFUND (+ COMMISSION_REVERSAL). Corrections are reversing entries referencing `reversesEntryId`.
- Commission rules are versioned and immutable (`commissionRules`); each booking stores the `commissionRuleId` it used.
- Settlement statements are computed from ledger entries; MVP 1 records manual settlement confirmation only. No wallets, no custody of operator funds.

## Consequences

- Reports sum integers; `dailyStats` is derived and can be rebuilt from the ledger.
- Retention: financial records are never deleted by TTL.
