# ADR 0021: Fail-closed environment guard and bound secrets

**Status:** Accepted

## Context

Mock adapters and dev-only callables (`payments-mockCompletePayment`, the mock payment provider, the mock webhook) must never run in production (CLAUDE.md rule 11). The review (`docs/reviews/PAYMENT_REVIEW.md` H10, H11, C2) found three problems:

- The production guard trusted `FUNCTIONS_EMULATOR`, and `BUSIT_ENV` defaulted to a non-production value, so a misconfigured deploy failed open.
- The mock webhook had a public default secret in source.
- The QR signing secrets were read via `defineSecret` but not bound to the functions that use them, so a deployed function could not read them.

## Decision

1. `resolveEnvironment({emulatorFlag, projectId, busitEnv})` in `functions/src/lib/config.ts` is pure and fails closed. It applies these rules in order:
   - A project id matching `PRODUCTION_PROJECT_PATTERN` (`prod` or `production` as a `-`/`_`-delimited token, e.g. `busit-zm-prod`) is **production**. No flag or parameter overrides this.
   - `BUSIT_ENV=production`, or any unknown `BUSIT_ENV` value, is **production**. `BUSIT_ENV` now defaults to `production`.
   - The emulator flag counts only for an empty project id, a `demo-*` project or an allow-listed non-production project, and gives **local**.
   - An allow-listed project (`NON_PRODUCTION_PROJECTS`: `busit-zm-dev`, legacy `bus-it-dev`) is **dev**, or **staging** when declared.
   - Anything else is **production**.
2. `assertNotProduction()` and `isEmulator()` use this resolution. A new non-production project must be added to `NON_PRODUCTION_PROJECTS` explicitly.
3. Webhook secrets come only from Secret Manager (`MOCK_WEBHOOK_SECRET = defineSecret(...)`). There is no default value. An unset secret makes the provider route return 404 `PROVIDER_DISABLED`.
4. Every function that signs or verifies QR codes binds `QR_SECRETS` (`QR_SIGNING_KEY`, `QR_KEY_ID`) through its `secrets` option. These functions are `payments-getPaymentStatus`, `payments-resolvePaymentException`, `payments-mockCompletePayment`, `payments-reconcilePending`, `payments-webhook`, `boarding-validateScan`, `boarding-downloadOfflineManifest` and `parcels-registerParcel`. The webhook also binds `WEBHOOK_SECRETS`. Unit tests check the bindings through each function's `__endpoint.secretEnvironmentVariables`.

## Consequences

- Deploying requires the secrets to exist in Secret Manager for the project: `QR_SIGNING_KEY`, `QR_KEY_ID` and `MOCK_WEBHOOK_SECRET`. In production `MOCK_WEBHOOK_SECRET` must still exist so the deploy binds, but its value is irrelevant: the mock provider is refused there. Use a random value.
- A deploy to a project that is not allow-listed behaves as production: mocks are refused. This is intended, so a new dev or staging project must be added to the allow-list first.
- Real provider secrets will be added to `WEBHOOK_SECRETS` the same way when the adapters land.
