import { randomUUID } from 'node:crypto';

export const CORRELATION_HEADER = 'x-correlation-id';
const VALID = /^[A-Za-z0-9-]{8,64}$/;

/** Accept a well-formed client-supplied correlation id, otherwise mint one. */
export function resolveCorrelationId(
  headers?: Record<string, string | string[] | undefined>,
): string {
  const raw = headers?.[CORRELATION_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value && VALID.test(value) ? value : randomUUID();
}
