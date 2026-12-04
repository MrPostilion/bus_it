/**
 * Signed QR token format (docs/adr/0008). Signing/verification lives in functions (Node
 * crypto) and the crew app (Dart); this module only fixes the wire format.
 *
 *   <prefix>.<base64url(JSON payload)>.<base64url(Ed25519 signature over "<prefix>.<payloadB64>")>
 *
 * Payload carries opaque ids only; never names, phone numbers or amounts.
 */
export const QR_TICKET_PREFIX = 'BIT1';
export const QR_PARCEL_PREFIX = 'BIP1';
export const QR_MANIFEST_PREFIX = 'BIM1';

export interface QrTicketPayload {
  /** ticketId */
  t: string;
  /** tripId */
  r: string;
  /** key id */
  k: string;
  /** issued-at, epoch seconds */
  i: number;
}

export interface QrParcelPayload {
  /** parcelId */
  p: string;
  k: string;
  i: number;
}

export interface SplitToken {
  prefix: string;
  payloadB64: string;
  signatureB64: string;
  signingInput: string;
}

/** Structural split only; does not verify anything. Returns null for malformed input. */
export function splitQrToken(token: string): SplitToken | null {
  if (token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, payloadB64, signatureB64] = parts as [string, string, string];
  if (![QR_TICKET_PREFIX, QR_PARCEL_PREFIX, QR_MANIFEST_PREFIX].includes(prefix)) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(signatureB64)) return null;
  return { prefix, payloadB64, signatureB64, signingInput: `${prefix}.${payloadB64}` };
}
