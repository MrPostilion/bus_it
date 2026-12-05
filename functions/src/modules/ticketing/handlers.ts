/** Callable wrappers for module ticketing. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const getTicket = callable('ticketing-getTicket', (input, ctx) =>
  svc.getTicket(defaultDeps(), toServiceCtx(ctx), input),
);
export const retrieveTickets = callable('ticketing-retrieveTickets', (input, ctx) =>
  svc.retrieveTickets(defaultDeps(), toServiceCtx(ctx), input),
);
export const getTicketPdf = callable('ticketing-getTicketPdf', (input, ctx) =>
  svc.getTicketPdf(defaultDeps(), toServiceCtx(ctx), input),
);
export const reprintTicket = callable('ticketing-reprintTicket', (input, ctx) =>
  svc.reprintTicket(defaultDeps(), toServiceCtx(ctx), input),
);
