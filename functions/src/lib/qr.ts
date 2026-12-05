/**
 * Ed25519 QR token signing and verification (docs/adr/0008).
 *
 * Wire format is fixed in `@bus-it/shared/qr`: `<prefix>.<payloadB64>.<sigB64>` where the
 * signature covers `<prefix>.<payloadB64>`. Payloads carry opaque ids only.
 *
 * The private key lives in Secret Manager (`defineSecret`) and is read lazily, so unit tests
 * can inject a key pair without touching Secret Manager. Crew devices receive only public keys
 * (`config/qrPublicKeys`) and validate offline.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { defineSecret } from 'firebase-functions/params';
import {
  QR_MANIFEST_PREFIX,
  QR_TICKET_PREFIX,
  splitQrToken,
  type QrTicketPayload,
} from '@bus-it/shared';

/** PEM-encoded Ed25519 private key. Set with `firebase functions:secrets:set QR_SIGNING_KEY`. */
export const QR_SIGNING_KEY = defineSecret('QR_SIGNING_KEY');
/** Key id published alongside the public key so rotation is possible without breaking old tokens. */
export const QR_KEY_ID = defineSecret('QR_KEY_ID');
/**
 * Bind these on every function that signs or verifies tokens (`secrets: [...QR_SECRETS]`):
 * a deployed function can only read a secret it declares (docs/adr/0021).
 */
export const QR_SECRETS = [QR_SIGNING_KEY, QR_KEY_ID];

export interface KeyPair {
  kid: string;
  privateKeyPem: string;
  publicKeyPem: string;
}

let override: KeyPair | null = null;
let cached: KeyPair | null = null;

/** Test seam: inject a deterministic key pair. Pass null to fall back to Secret Manager. */
export function setQrKeyPairForTests(pair: KeyPair | null): void {
  override = pair;
  cached = null;
}

/** Generates a throwaway Ed25519 pair (tests and local tooling only). */
export function generateKeyPair(kid = 'test-1'): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    kid,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function currentKeyPair(): KeyPair {
  if (override) return override;
  if (cached) return cached;
  const privateKeyPem = QR_SIGNING_KEY.value();
  const kid = QR_KEY_ID.value() || 'k1';
  if (!privateKeyPem) {
    throw new Error('QR_SIGNING_KEY is not configured');
  }
  const publicKeyPem = createPublicKey(createPrivateKey(privateKeyPem))
    .export({ type: 'spki', format: 'pem' })
    .toString();
  cached = { kid, privateKeyPem, publicKeyPem };
  return cached;
}

const b64url = (buf: Buffer): string => buf.toString('base64url');

/** Signs `<prefix>.<payloadB64>` and returns the full token. */
export function signToken(prefix: string, payload: unknown): string {
  const key = currentKeyPair();
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signingInput = `${prefix}.${payloadB64}`;
  const signature = sign(
    null,
    Buffer.from(signingInput, 'utf8'),
    createPrivateKey(key.privateKeyPem),
  );
  return `${signingInput}.${b64url(signature)}`;
}

/** Signs a ticket token. `issuedAtSeconds` comes from the injected Clock. */
export function signTicketToken(payload: Omit<QrTicketPayload, 'k' | 'i'> & { i: number }): string {
  const key = currentKeyPair();
  return signToken(QR_TICKET_PREFIX, { ...payload, k: key.kid });
}

export interface VerifyResult {
  valid: boolean;
  payload: Record<string, unknown> | null;
  reason: 'OK' | 'MALFORMED' | 'BAD_SIGNATURE' | 'WRONG_PREFIX' | 'UNKNOWN_KEY';
}

/** Verifies a token against the current key (and any supplied rotation keys). */
export function verifyToken(token: string, extraKeys: readonly KeyPair[] = []): VerifyResult {
  const split = splitQrToken(token);
  if (!split) return { valid: false, payload: null, reason: 'MALFORMED' };
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(split.payloadB64, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return { valid: false, payload: null, reason: 'MALFORMED' };
  }
  const kid = typeof payload.k === 'string' ? payload.k : null;
  const candidates = [currentKeyPair(), ...extraKeys].filter((k) => !kid || k.kid === kid);
  if (candidates.length === 0) return { valid: false, payload, reason: 'UNKNOWN_KEY' };
  const signature = Buffer.from(split.signatureB64, 'base64url');
  for (const key of candidates) {
    const ok = verify(
      null,
      Buffer.from(split.signingInput, 'utf8'),
      createPublicKey(key.publicKeyPem),
      signature,
    );
    if (ok) return { valid: true, payload, reason: 'OK' };
  }
  return { valid: false, payload, reason: 'BAD_SIGNATURE' };
}

/** Public keys published to crew devices for offline validation. */
export function publicKeys(): { kid: string; publicKey: string }[] {
  const key = currentKeyPair();
  return [{ kid: key.kid, publicKey: key.publicKeyPem }];
}

/** Key id used for tokens signed right now. */
export function currentKeyId(): string {
  return currentKeyPair().kid;
}

/** Signature over an offline manifest: sha256 of the canonical entries JSON + tripId + version. */
export function signManifest(canonical: string): string {
  const key = currentKeyPair();
  return b64url(sign(null, Buffer.from(canonical, 'utf8'), createPrivateKey(key.privateKeyPem)));
}

export { QR_MANIFEST_PREFIX, QR_TICKET_PREFIX };
