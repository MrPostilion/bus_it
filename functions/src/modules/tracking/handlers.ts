/** Callable wrappers for module tracking. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const registerDevice = callable('tracking-registerDevice', (input, ctx) =>
  svc.registerDevice(defaultDeps(), toServiceCtx(ctx), input),
);
export const publishLocations = callable('tracking-publishLocations', (input, ctx) =>
  svc.publishLocations(defaultDeps(), toServiceCtx(ctx), input),
);
export const getFleetOverview = callable('tracking-getFleetOverview', (input, ctx) =>
  svc.getFleetOverview(defaultDeps(), toServiceCtx(ctx), input),
);
