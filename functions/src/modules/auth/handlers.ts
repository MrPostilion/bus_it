/** Callable wrappers for module auth. */
import { callable, type AuthedHandlerContext } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

function identity(ctx: AuthedHandlerContext): svc.TokenIdentity {
  const t = ctx.request.auth?.token as
    { phone_number?: string; email?: string; name?: string } | undefined;
  return { phoneE164: t?.phone_number ?? null, email: t?.email ?? null, name: t?.name ?? null };
}

export const getMyProfile = callable('auth-getMyProfile', (_input, ctx) =>
  svc.getMyProfile(defaultDeps(), toServiceCtx(ctx), identity(ctx)),
);
export const updateMyProfile = callable('auth-updateMyProfile', (input, ctx) =>
  svc.updateMyProfile(defaultDeps(), toServiceCtx(ctx), input, identity(ctx)),
);
export const createPlatformUser = callable('auth-createPlatformUser', (input, ctx) =>
  svc.createPlatformUser(defaultDeps(), toServiceCtx(ctx), input),
);
export const deactivatePlatformUser = callable('auth-deactivatePlatformUser', (input, ctx) =>
  svc.deactivatePlatformUser(defaultDeps(), toServiceCtx(ctx), input),
);
