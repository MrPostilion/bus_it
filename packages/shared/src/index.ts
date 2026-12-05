/**
 * @bus-it/shared — the contract between functions, web apps and (by mirroring) the crew app.
 * Changing anything here is an API change: update docs/API_SPECIFICATION.md and
 * docs/DATABASE_SCHEMA.md in the same change.
 */
export * from './enums.js';
export * from './roles.js';
export * from './collections.js';
export * from './errors.js';
export * from './money.js';
export * from './state-machines.js';
export * from './parcels.js';
export * from './time.js';
export * from './geo.js';
export * from './qr.js';
export * from './pdf.js';
export * from './types/documents.js';
export * from './schemas/index.js';
export * from './callables.js';
export * from './brand.js';

/** Default application name; configurable per deployment (docs/adr/0018). */
export const DEFAULT_APP_NAME = 'Bus-It';
