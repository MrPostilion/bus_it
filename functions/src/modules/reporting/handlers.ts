/** Callable wrappers for module reporting. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const getOperatorDashboard = callable('reporting-getOperatorDashboard', (input, ctx) =>
  svc.getOperatorDashboard(defaultDeps(), toServiceCtx(ctx), input),
);
export const getSalesReport = callable('reporting-getSalesReport', (input, ctx) =>
  svc.getSalesReport(defaultDeps(), toServiceCtx(ctx), input),
);
export const exportReport = callable('reporting-exportReport', (input, ctx) =>
  svc.exportReport(defaultDeps(), toServiceCtx(ctx), input),
);
export const getPlatformDashboard = callable('reporting-getPlatformDashboard', (input, ctx) =>
  svc.getPlatformDashboard(defaultDeps(), toServiceCtx(ctx), input),
);
export const listTransactions = callable('reporting-listTransactions', (input, ctx) =>
  svc.listTransactions(defaultDeps(), toServiceCtx(ctx), input),
);
export const generateSettlement = callable('reporting-generateSettlement', (input, ctx) =>
  svc.generateSettlement(defaultDeps(), toServiceCtx(ctx), input),
);
export const confirmSettlement = callable('reporting-confirmSettlement', (input, ctx) =>
  svc.confirmSettlement(defaultDeps(), toServiceCtx(ctx), input),
);
