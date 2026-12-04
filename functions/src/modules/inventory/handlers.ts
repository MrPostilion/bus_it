/** Callable wrappers for module inventory. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const holdSeats = callable('inventory-holdSeats', (input, ctx) =>
  svc.holdSeats(defaultDeps(), toServiceCtx(ctx), input),
);
export const releaseHold = callable('inventory-releaseHold', (input, ctx) =>
  svc.releaseHold(defaultDeps(), toServiceCtx(ctx), input),
);
export const blockSeats = callable('inventory-blockSeats', (input, ctx) =>
  svc.blockSeats(defaultDeps(), toServiceCtx(ctx), input),
);
