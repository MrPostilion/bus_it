/** Callable wrappers for module routes (cities, stations, routes). */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const upsertCity = callable('routes-upsertCity', (input, ctx) =>
  svc.upsertCity(defaultDeps(), toServiceCtx(ctx), input),
);
export const createStation = callable('routes-createStation', (input, ctx) =>
  svc.createStation(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateStation = callable('routes-updateStation', (input, ctx) =>
  svc.updateStation(defaultDeps(), toServiceCtx(ctx), input),
);
export const createRoute = callable('routes-createRoute', (input, ctx) =>
  svc.createRoute(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateRoute = callable('routes-updateRoute', (input, ctx) =>
  svc.updateRoute(defaultDeps(), toServiceCtx(ctx), input),
);
export const setRouteStatus = callable('routes-setRouteStatus', (input, ctx) =>
  svc.setRouteStatus(defaultDeps(), toServiceCtx(ctx), input),
);
