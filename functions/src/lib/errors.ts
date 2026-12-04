/**
 * Error model: services throw AppError(appCode, message, meta?). The withAuth wrapper maps
 * every error to HttpsError(httpsCode, safeMessage, {appCode, correlationId, fields?, meta?}).
 * Unknown errors become INTERNAL with a generic message; details go to logs only.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { ZodError } from 'zod';
import {
  APP_ERROR_HTTPS_CODE,
  AppErrorCode,
  InvalidTransitionError,
  type AppErrorDetails,
} from '@bus-it/shared';

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string = code,
    public readonly meta?: Record<string, unknown>,
    public readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function zodFieldErrors(err: ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const path = issue.path.map(String).join('.') || '_';
    (fields[path] ??= []).push(issue.message);
  }
  return fields;
}

/** Normalises any thrown value to an AppError (pure; unit-testable). */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return new AppError(
      AppErrorCode.VALIDATION_FAILED,
      'Request validation failed',
      undefined,
      zodFieldErrors(err),
    );
  }
  if (err instanceof InvalidTransitionError) {
    return new AppError(AppErrorCode.INVALID_STATE_TRANSITION, err.message, {
      entity: err.entity,
      from: err.from,
      to: err.to,
    });
  }
  return new AppError(AppErrorCode.INTERNAL, 'An internal error occurred');
}

export function toHttpsError(err: unknown, correlationId: string): HttpsError {
  if (err instanceof HttpsError) return err;
  const appErr = toAppError(err);
  const details: AppErrorDetails = { appCode: appErr.code, correlationId };
  if (appErr.fields) details.fields = appErr.fields;
  if (appErr.meta) details.meta = appErr.meta;
  return new HttpsError(APP_ERROR_HTTPS_CODE[appErr.code], appErr.message, details);
}
