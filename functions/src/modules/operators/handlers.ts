/** Callable wrappers for module operators (thin: parse -> service -> return). */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as operators from './service.js';
import * as employees from './employees.js';

export const submitApplication = callable('operators-submitApplication', (input, ctx) => {
  const token = ctx.request.auth?.token as
    { email?: string; email_verified?: boolean; name?: string } | undefined;
  return operators.submitApplication(defaultDeps(), toServiceCtx(ctx), input, {
    email: token?.email ?? null,
    emailVerified: token?.email_verified === true,
    displayName: token?.name ?? null,
  });
});

export const createOperator = callable('operators-createOperator', (input, ctx) =>
  operators.createOperator(defaultDeps(), toServiceCtx(ctx), input),
);
export const approveOperator = callable('operators-approveOperator', (input, ctx) =>
  operators.approveOperator(defaultDeps(), toServiceCtx(ctx), input),
);
export const suspendOperator = callable('operators-suspendOperator', (input, ctx) =>
  operators.suspendOperator(defaultDeps(), toServiceCtx(ctx), input),
);
export const reactivateOperator = callable('operators-reactivateOperator', (input, ctx) =>
  operators.reactivateOperator(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateOperator = callable('operators-updateOperator', (input, ctx) =>
  operators.updateOperator(defaultDeps(), toServiceCtx(ctx), input),
);

export const inviteEmployee = callable('operators-inviteEmployee', (input, ctx) =>
  employees.inviteEmployee(defaultDeps(), toServiceCtx(ctx), input),
);
export const updateEmployee = callable('operators-updateEmployee', (input, ctx) =>
  employees.updateEmployee(defaultDeps(), toServiceCtx(ctx), input),
);
export const deactivateEmployee = callable('operators-deactivateEmployee', (input, ctx) =>
  employees.deactivateEmployee(defaultDeps(), toServiceCtx(ctx), input),
);
export const reactivateEmployee = callable('operators-reactivateEmployee', (input, ctx) =>
  employees.reactivateEmployee(defaultDeps(), toServiceCtx(ctx), input),
);
export const setPermissionOverrides = callable('operators-setPermissionOverrides', (input, ctx) =>
  employees.setPermissionOverrides(defaultDeps(), toServiceCtx(ctx), input),
);
