/** Callable wrappers for module notifications. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const registerPushToken = callable('notifications-registerPushToken', (input, ctx) =>
  svc.registerPushToken(defaultDeps(), toServiceCtx(ctx), input),
);
export const retryNotification = callable('notifications-retryNotification', (input, ctx) =>
  svc.retryNotification(defaultDeps(), toServiceCtx(ctx), input),
);
