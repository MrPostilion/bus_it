/**
 * Bus-It Cloud Functions entry point (modular monolith, docs/adr/0002).
 *
 * Each module exports its functions as a group so deployed names are `<module>-<action>`,
 * matching CALLABLES in @bus-it/shared (Week 1: auth, operators, routes, fleet).
 */
import './lib/runtime.js';

export * as auth from './modules/auth/index.js';
export * as operators from './modules/operators/index.js';
export * as routes from './modules/routes/index.js';
export * as fleet from './modules/fleet/index.js';
export * as trips from './modules/trips/index.js';
export * as inventory from './modules/inventory/index.js';
export * as bookings from './modules/bookings/index.js';
export * as payments from './modules/payments/index.js';
export { paymentsWebhook } from './modules/payments/webhook.js';
