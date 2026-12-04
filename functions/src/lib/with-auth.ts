/**
 * `callable(name, handler)` — the ONLY way to define a Bus-It callable.
 *
 * Per request it: attaches a correlationId; enforces App Check (deployed only); rejects
 * dev-only callables in production; authenticates and resolves AuthContext from custom
 * claims + users/{uid} (staff: status, claims version, MFA, permission overrides); checks
 * the registry's required permissions; validates input with the shared Zod schema (strict);
 * runs the handler; validates output outside production; maps every error to HttpsError
 * with {appCode, correlationId}.
 *
 * Handlers stay thin: parse -> call a pure service -> return. Tenant resolution happens in
 * the handler via resolveTenant/requireTenant (it depends on the input's targetOperatorId).
 */
import { onCall, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https';
import type { z } from 'zod';
import {
  AppErrorCode,
  CALLABLES,
  Collections,
  type CallableName,
  type UserDoc,
} from '@bus-it/shared';
import {
  assertNotProduction,
  enforceAppCheck,
  isProduction,
  REGION,
  REQUIRE_STAFF_MFA,
  isEmulator,
} from './config.js';
import { AppError, toHttpsError } from './errors.js';
import {
  buildAuthContext,
  hasAnyPermission,
  needsUserRecord,
  type AuthContext,
  type TokenLike,
} from './auth-context.js';
import { resolveCorrelationId } from './correlation.js';
import { createLogger, type Logger } from './logger.js';
import { db } from './firebase.js';

type Def<N extends CallableName> = (typeof CALLABLES)[N];
export type ParsedInput<N extends CallableName> = z.output<Def<N>['input']>;
export type HandlerOutput<N extends CallableName> = z.input<Def<N>['output']>;

export interface HandlerContext {
  /** null only for PUBLIC callables invoked without sign-in. */
  auth: AuthContext | null;
  correlationId: string;
  log: Logger;
  appCheckVerified: boolean;
  /** Raw request, for rate-limit keys (IP) on PUBLIC callables. */
  request: CallableRequest<unknown>;
}

export interface AuthedHandlerContext extends HandlerContext {
  auth: AuthContext;
}

export type CallableRuntimeOptions = Pick<
  CallableOptions,
  | 'secrets'
  | 'memory'
  | 'timeoutSeconds'
  | 'minInstances'
  | 'maxInstances'
  | 'concurrency'
  | 'consumeAppCheckToken'
>;

async function loadUser(uid: string): Promise<UserDoc | null> {
  const snap = await db().collection(Collections.USERS).doc(uid).get();
  return snap.exists ? (snap.data() as UserDoc) : null;
}

export async function resolveAuth(request: CallableRequest<unknown>): Promise<AuthContext | null> {
  if (!request.auth) return null;
  const token = request.auth.token as unknown as TokenLike;
  const user = needsUserRecord(token) ? await loadUser(request.auth.uid) : null;
  return buildAuthContext(request.auth.uid, token, user, {
    requireStaffMfa: isEmulator() ? false : REQUIRE_STAFF_MFA.value(),
  });
}

export function callable<N extends CallableName>(
  name: N,
  handler: (
    input: ParsedInput<N>,
    ctx: Def<N>['access'] extends 'PUBLIC' ? HandlerContext : AuthedHandlerContext,
  ) => Promise<HandlerOutput<N>>,
  options: CallableRuntimeOptions = {},
) {
  const def = CALLABLES[name];
  return onCall(
    {
      region: REGION,
      enforceAppCheck: enforceAppCheck(),
      ...options,
    },
    async (request) => {
      const correlationId = resolveCorrelationId(
        request.rawRequest?.headers as Record<string, string | undefined>,
      );
      const log = createLogger({ correlationId, callable: name });
      const started = Date.now();
      try {
        if ('devOnly' in def && def.devOnly) assertNotProduction(name);

        const auth = await resolveAuth(request);
        if (def.access !== 'PUBLIC') {
          if (!auth) throw new AppError(AppErrorCode.UNAUTHENTICATED, 'Sign-in required');
          if (Array.isArray(def.access) && !hasAnyPermission(auth, def.access)) {
            throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Missing permission');
          }
        }

        const parsed = def.input.safeParse(request.data ?? {});
        if (!parsed.success) throw parsed.error;

        const ctxLog = auth
          ? log.child({ uid: auth.uid, role: auth.role, operatorId: auth.operatorId })
          : log;
        const ctx = {
          auth,
          correlationId,
          log: ctxLog,
          appCheckVerified: Boolean(request.app),
          request,
        };
        const result = await handler(parsed.data as ParsedInput<N>, ctx as AuthedHandlerContext);

        // Contract drift check: strict outside production, warning in production.
        const out = def.output.safeParse(result);
        if (!out.success) {
          if (!isProduction())
            throw new AppError(AppErrorCode.INTERNAL, 'Output contract violation');
          ctxLog.warn('output contract violation', { issues: out.error.issues.length });
        }
        ctxLog.info('callable ok', { ms: Date.now() - started });
        return result;
      } catch (err) {
        const httpsErr = toHttpsError(err, correlationId);
        const level = httpsErr.code === 'internal' ? 'error' : 'warn';
        log[level]('callable failed', {
          ms: Date.now() - started,
          code: httpsErr.code,
          appCode: (httpsErr.details as { appCode?: string } | undefined)?.appCode,
          err:
            err instanceof Error
              ? { name: err.name, message: err.message, stack: err.stack }
              : String(err),
        });
        throw httpsErr;
      }
    },
  );
}
