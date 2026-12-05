/** Callable wrappers for module payments (cashier shifts, Week 3 payments and refunds). */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';
import * as pay from './payment-service.js';

export const openShift = callable('payments-openShift', (input, ctx) =>
  svc.openShift(defaultDeps(), toServiceCtx(ctx), input),
);
export const closeShift = callable('payments-closeShift', (input, ctx) =>
  svc.closeShift(defaultDeps(), toServiceCtx(ctx), input),
);
export const reconcileShift = callable('payments-reconcileShift', (input, ctx) =>
  svc.reconcileShift(defaultDeps(), toServiceCtx(ctx), input),
);
export const setCommissionRule = callable('payments-setCommissionRule', (input, ctx) =>
  svc.setCommissionRule(defaultDeps(), toServiceCtx(ctx), input),
);

export const initiatePayment = callable('payments-initiatePayment', (input, ctx) =>
  pay.initiatePayment(defaultDeps(), toServiceCtx(ctx), input),
);
export const getPaymentStatus = callable('payments-getPaymentStatus', (input, ctx) =>
  pay.getPaymentStatus(defaultDeps(), toServiceCtx(ctx), input),
);
export const requestRefund = callable('payments-requestRefund', (input, ctx) =>
  pay.requestRefund(defaultDeps(), toServiceCtx(ctx), input),
);
export const decideRefund = callable('payments-decideRefund', (input, ctx) =>
  pay.decideRefund(defaultDeps(), toServiceCtx(ctx), input),
);
export const resolvePaymentException = callable('payments-resolvePaymentException', (input, ctx) =>
  pay.resolvePaymentException(defaultDeps(), toServiceCtx(ctx), input),
);
export const mockCompletePayment = callable('payments-mockCompletePayment', (input, ctx) =>
  pay.mockCompletePayment(defaultDeps(), toServiceCtx(ctx), input),
);
