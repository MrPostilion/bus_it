# ADR 0005: Auth, custom claims and tenancy

**Status:** Accepted

## Decision

**Sign-in.** Firebase Auth (with Identity Platform, required for TOTP MFA):

- Customers: phone OTP. "Guest checkout" = phone OTP sign-in without a profile; the verified phone is the ticket-retrieval credential.
- Drivers and conductors: phone OTP.
- Ticket/parcel agents: email + password.
- Platform roles, OPERATOR_ADMIN, OPERATOR_MANAGER: email + password + **TOTP MFA** (enforced server-side from the ID token's `firebase.sign_in_second_factor`; `REQUIRE_STAFF_MFA` param, false only in the emulator).

**Claims.** Custom claims `{ role, operatorId?, cv }` are set only by backend functions (employee/operator callables, bootstrap script). No claim = CUSTOMER. Permissions are **not** in claims (1000-byte limit): they are derived from `ROLE_PERMISSIONS[role]` plus per-user `permissionGrants`/`permissionRevokes` on `users/{uid}`; platform-only permissions are always stripped from operator roles.

**Per-call check for staff.** `callable()` reads `users/{uid}` for every non-customer call and rejects if `status != ACTIVE` (ACCOUNT_INACTIVE) or `claimsVersion != cv` or role/operator differ (STALE_CLAIMS). Deactivation = disable Auth user + revoke refresh tokens + bump `claimsVersion`, so it takes effect on the next call, not after the 1-hour ID-token lifetime.

**One role per account** in MVP 1. A person needing two roles uses two accounts (open question in ARCHITECTURE.md).

**Tenancy.** Top-level collections with an `operatorId` field (not `operators/{id}/...` subtrees) because customers search and buy across operators, platform admins query across tenants, and collection-group queries on nested trees complicate rules and indexes. Every callable derives the tenant from claims (`resolveTenant` / `requireTenant`). Platform roles may pass `targetOperatorId`; the operation is flagged `crossTenant` and audited. An operator role passing a different `targetOperatorId` gets TENANT_MISMATCH. Loading another tenant's document returns NOT_FOUND (no existence oracle).

**Bootstrap.** The first PLATFORM_SUPER_ADMIN is created by an Admin-SDK script run by a project owner (`functions/scripts/`, Week 1), not by a callable.

## Consequences

- One extra document read per staff call (~1 ms in-region; negligible cost).
- Rules use `request.auth.token.operatorId` and `role` for read isolation; they cannot see grants/revokes, so rules grant reads by role only.
