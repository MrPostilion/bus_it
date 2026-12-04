/** Callable wrappers for module bookings. */
import { callable } from '../../lib/with-auth.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

export const createBooking = callable('bookings-createBooking', (input, ctx) =>
  svc.createBooking(defaultDeps(), toServiceCtx(ctx), input),
);
export const createCounterBooking = callable('bookings-createCounterBooking', (input, ctx) =>
  svc.createCounterBooking(defaultDeps(), toServiceCtx(ctx), input),
);
export const getBooking = callable('bookings-getBooking', (input, ctx) =>
  svc.getBooking(defaultDeps(), toServiceCtx(ctx), input),
);
export const lookupBooking = callable('bookings-lookupBooking', (input, ctx) =>
  svc.lookupBooking(defaultDeps(), toServiceCtx(ctx), input),
);
export const listBookings = callable('bookings-listBookings', (input, ctx) =>
  svc.listBookings(defaultDeps(), toServiceCtx(ctx), input),
);
export const cancelBooking = callable('bookings-cancelBooking', (input, ctx) =>
  svc.cancelBooking(defaultDeps(), toServiceCtx(ctx), input),
);
