# ADR 0008: Ed25519 signed QR tokens with key ids

**Status:** Accepted

## Decision

- Ticket QR = `BIT1.<base64url(JSON {t: ticketId, r: tripId, k: kid, i: issuedAtEpochSec})>.<base64url(Ed25519 signature over "BIT1.<payload>")>`. Parcel labels use `BIP1` with `{p: parcelId, k, i}`; offline manifests are signed with prefix `BIM1`. No PII, no amounts.
- Private keys live in Secret Manager (`defineSecret('QR_SIGNING_KEYS')`, JSON `{activeKid, keys: {kid: pkcs8Pem}}`), bound only to functions that sign (ticketing, parcels, boarding manifest).
- Public keys are published to `config/qrPublicKeys` (`{activeKid, keys: [{kid, publicKey, status}]}`), readable by staff; the crew app caches them for offline validation.
- **Rotation:** add new kid as VERIFY_ONLY → distribute to devices → make it ACTIVE (new tickets) → old kid stays VERIFY_ONLY until all tickets signed with it are past travel date → REVOKED. Compromise: mark REVOKED immediately and re-issue affected tickets.
- **Replay:** a QR is a bearer identifier. Replays are defeated by single-use boarding (atomic ISSUED→BOARDED transition), trip binding (`r` must equal the scanning trip) and status checks. Screenshots of a valid ticket allow only one boarding.
- Label QR identifies a parcel only; release always needs OTP + employee confirmation (ADR 0017 / parcels flow).

## Consequences

- Node `crypto.sign(null, data, key)` supports Ed25519 natively; Dart uses `cryptography`/`ed25519_edwards`.
- Token length ~140 chars, fine for QR version 6–8 with medium error correction.
