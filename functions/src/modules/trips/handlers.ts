/** Callable wrappers for module trips. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const createTrip = callable('trips-createTrip', (input, ctx) =>
  svc.createTrip(defaultDeps(), toServiceCtx(ctx), input),
);
export const bulkCreateTrips = callable('trips-bulkCreateTrips', (input, ctx) =>
  svc.bulkCreateTrips(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateTrip = callable('trips-updateTrip', (input, ctx) =>
  svc.updateTrip(defaultDeps(), toServiceCtx(ctx), input),
);
export const assignResources = callable('trips-assignResources', (input, ctx) =>
  svc.assignResources(defaultDeps(), toServiceCtx(ctx), input),
);
export const publishTrip = callable('trips-publishTrip', (input, ctx) =>
  svc.publishTrip(defaultDeps(), toServiceCtx(ctx), input),
);
export const cancelTrip = callable('trips-cancelTrip', (input, ctx) =>
  svc.cancelTrip(defaultDeps(), toServiceCtx(ctx), input),
);
export const searchTrips = callable('trips-searchTrips', (input) =>
  svc.searchTrips(defaultDeps(), input),
);
