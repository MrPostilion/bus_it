/**
 * Structured logging to Cloud Logging. Every entry carries correlationId plus whatever
 * context was bound (callable, uid, operatorId). Never log PII or secrets: use redact().
 */
import * as fnLogger from 'firebase-functions/logger';

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

const SENSITIVE_KEY =
  /phone|msisdn|email|otp|pin|password|secret|token|signature|authorization|idnumber/i;

/** Deep-copies `value`, masking sensitive keys and E.164-looking strings. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth]';
  if (typeof value === 'string') {
    return /^\+\d{8,15}$/.test(value) ? `${value.slice(0, 4)}****${value.slice(-2)}` : value;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function createLogger(base: LogFields): Logger {
  const emit =
    (fn: (msg: string, data: LogFields) => void) =>
    (message: string, fields: LogFields = {}): void =>
      fn(message, { ...base, ...(redact(fields) as LogFields) });
  return {
    debug: emit((m, d) => fnLogger.debug(m, d)),
    info: emit((m, d) => fnLogger.info(m, d)),
    warn: emit((m, d) => fnLogger.warn(m, d)),
    error: emit((m, d) => fnLogger.error(m, d)),
    child: (fields) => createLogger({ ...base, ...fields }),
  };
}
