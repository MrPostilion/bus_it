/** Callable wrappers for module audit. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const queryAuditLogs = callable('audit-queryAuditLogs', (input, ctx) =>
  svc.queryAuditLogs(defaultDeps(), toServiceCtx(ctx), input),
);
export const createSupportCase = callable('audit-createSupportCase', (input, ctx) =>
  svc.createSupportCase(defaultDeps(), toServiceCtx(ctx), input),
);
