# Firebase setup — live projects

Record of how the real Firebase projects were set up, and what is still manual. Started 2026-12-05.

## Projects

| Alias  | Project ID      | Number       | Plan  | Firestore                                  |
| ------ | --------------- | ------------ | ----- | ------------------------------------------ |
| `dev`  | `busit-zm-dev`  | 535421747880 | Blaze | `(default)`, `africa-south1`, PITR enabled |
| `prod` | `busit-zm-prod` | 806933975478 | Blaze | `(default)`, `africa-south1`, PITR enabled |

`.firebaserc` sets `default` to `busit-zm-dev`. Always pass `--project dev|prod` explicitly when
deploying. The prod ID ends in `-prod`, which the production guard treats as production; mock
payment, SMS and GPS adapters must refuse to run there (`assertNotProduction`).

The Firestore location is permanent. `africa-south1` was chosen by the product owner on 2026-12-05;
the data-residency question under Zambia's Data Protection Act 2021 is still open (Firebase Auth user
records are stored outside Africa regardless).

## Running the Firebase CLI on this machine

PowerShell blocks `npx.ps1`, so use `npx.cmd firebase-tools …` in PowerShell, or `npx firebase-tools …`
in Git Bash. The CLI is not installed globally.

## Done

| Step                                             | Dev              | Prod              | How                                                                                                                  |
| ------------------------------------------------ | ---------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Project created, Firebase added                  | ✅               | ✅                | `firebase projects:create`                                                                                           |
| Blaze plan + billing account                     | ✅               | ✅                | console (product owner)                                                                                              |
| Firestore API enabled                            | ✅               | ✅                | enabled by the first `firestore:rules` deploy                                                                        |
| Firestore database, `africa-south1`, PITR on     | ✅               | ✅                | `firestore:databases:create "(default)" --location africa-south1 --point-in-time-recovery ENABLED`                   |
| `firestore.rules` deployed                       | ✅ 2026-12-05    | ❌ no release     | Earlier deploys were no-ops: `firebase.json` lost its `firestore` block in 1f90c73. Dev had a deny-all ruleset       |
| `firestore.indexes.json` deployed (91 indexes)   | ✅ 2026-12-05    | ❌ 0 live         | Same cause; fixed in `firebase.json`, dev redeployed with `deploy --only firestore`. Verify with `firestore:indexes` |
| Secret `QR_SIGNING_KEY` (Ed25519, PKCS#8 PEM)    | ✅               | ✅                | generated in memory, piped to `functions:secrets:set --data-file -`; never written to disk                           |
| Secret `QR_KEY_ID`                               | ✅ `dev-2026-12` | ✅ `prod-2026-12` | `functions:secrets:set`                                                                                              |
| Storage bucket created, `storage.rules` deployed | ✅               | ✅                | console (product owner) + `deploy --only storage`, 2026-12-05                                                        |
| Auth: Identity Platform, Phone, Email            | ✅               | ⚠️ Phone only     | console (product owner, 2026-12-05); checked via Identity Toolkit admin API 2026-12-05                               |
| Auth: MFA with TOTP provider enabled             | ✅               | ❌ MFA disabled   | dev: admin API `PATCH config?updateMask=mfa` (TOTP, adjacentIntervals 5), 2026-12-05                                 |

Dev and prod have **different** QR keys, so a dev ticket never validates in prod. Both stored keys were
checked to parse as Ed25519 without printing them.

## Still to do

### Product owner, in the console

1. **Auth authorized domains** — add the hosting domains when apps are deployed (paused).
   Phone sign-in SMS is billed per message; check Zambia (+260) coverage and pricing.
2. _(Storage and Auth set up 2026-12-05.)_ **Prod Auth before go-live:** enable Email/Password sign-in
   and MFA with the TOTP provider (dev has both). Without TOTP, staff cannot enrol and every staff
   sign-in fails, because `REQUIRE_STAFF_MFA=true`.
   **Prod Firestore rules and indexes before go-live:** run
   `npx firebase-tools deploy --only firestore --project busit-zm-prod`, then confirm that
   `npx firebase-tools firestore:indexes --project busit-zm-prod` lists 91 and the Firestore rules
   release exists. Until 2026-12-05 `firebase.json` had no `firestore.rules`/`indexes` entries, so
   earlier Firestore deploys to both projects deployed nothing.
3. **Budget alerts** — https://console.cloud.google.com/billing → Budgets & alerts, one per project
   (suggested US$25/month dev, US$50/month prod; email at 50/90/100%). Alerts do not cap spending.
4. **App Check** — register reCAPTCHA Enterprise (web) and Play Integrity (Android) when the apps
   resume. Deployed callables enforce App Check (ADR 0011).

### Lead / DevOps, after the payment fixes land

5. _(`storage.rules` deployed to dev and prod 2026-12-05.)_
6. **Firestore TTL policies** (console → Firestore → TTL, or `gcloud firestore fields ttls update`;
   gcloud is not installed): `seatHolds.ttlAt`, `idempotencyKeys.expiresAt`, `outboxEvents.expiresAt`,
   `history.expiresAt` (collection group), `parcelOtps.ttlAt`, `rateLimits.expiresAt`,
   `notifications.expiresAt`, `pushTokens.ttlAt`. Never on financial, audit, booking, ticket, parcel or
   `uniqueKeys` collections. See `docs/DATA_OPERATIONS.md`.
7. **Scheduled Firestore exports** to a Cloud Storage bucket (backup beyond the 7-day PITR window).
8. _(`MOCK_WEBHOOK_SECRET` set on dev and prod 2026-12-05: 32 random bytes each, never printed.
   The webhook function binds it, so a deploy fails without it. In prod the mock provider is refused
   by the production guard; the secret exists only so the binding resolves.)_ A real provider's
   webhook secret is added the same way when one is chosen.
9. **Deploy functions to dev** (`deploy --only functions --project dev`) only after the Critical/High
   payment fixes pass review. Then bootstrap the first super admin:
   `npm run bootstrap:super-admin -- --project busit-zm-dev --email … --name …`.
10. Verify the QR secrets are bound to the functions that sign or verify tokens (review finding H11).
11. Prod gets functions only after the pilot-readiness security review.

## Key rotation (QR)

Set a new `QR_SIGNING_KEY` version and a new `QR_KEY_ID` (e.g. `prod-2027-06`), redeploy functions,
and keep the old public key accepted until every ticket signed with it has expired. Full runbook:
`docs/SECURITY.md` (QR key lifecycle).
