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
export * as ticketing from './modules/ticketing/index.js';
export * as boarding from './modules/boarding/index.js';
export * as tracking from './modules/tracking/index.js';
export * as parcels from './modules/parcels/index.js';
export * as notifications from './modules/notifications/index.js';
export * as reporting from './modules/reporting/index.js';
export * as audit from './modules/audit/index.js';
export { releaseExpiredHolds, onSeatWritten } from './modules/inventory/background.js';
export { reconcilePending } from './modules/payments/background.js';
