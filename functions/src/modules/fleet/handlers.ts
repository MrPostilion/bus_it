/** Callable wrappers for module fleet. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const createSeatLayout = callable('fleet-createSeatLayout', (input, ctx) =>
  svc.createSeatLayout(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateSeatLayout = callable('fleet-updateSeatLayout', (input, ctx) =>
  svc.updateSeatLayout(defaultDeps(), toServiceCtx(ctx), input),
);
export const createBus = callable('fleet-createBus', (input, ctx) =>
  svc.createBus(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateBus = callable('fleet-updateBus', (input, ctx) =>
  svc.updateBus(defaultDeps(), toServiceCtx(ctx), input),
);
export const setBusStatus = callable('fleet-setBusStatus', (input, ctx) =>
  svc.setBusStatus(defaultDeps(), toServiceCtx(ctx), input),
);
