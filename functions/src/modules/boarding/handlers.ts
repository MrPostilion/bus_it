/** Callable wrappers for module boarding. */
import { callable } from '../../lib/with-auth.js';
import { QR_SECRETS } from '../../lib/qr.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

/** H11: QR verification and manifest signing read the key from Secret Manager. */
const USES_QR_KEY = { secrets: [...QR_SECRETS] };

export const validateScan = callable(
  'boarding-validateScan',
  (input, ctx) => svc.validateScan(defaultDeps(), toServiceCtx(ctx), input),
  USES_QR_KEY,
);
export const manualBoard = callable('boarding-manualBoard', (input, ctx) =>
  svc.manualBoard(defaultDeps(), toServiceCtx(ctx), input),
);
export const getManifest = callable('boarding-getManifest', (input, ctx) =>
  svc.getManifest(defaultDeps(), toServiceCtx(ctx), input),
);
export const designateOfflineDevice = callable('boarding-designateOfflineDevice', (input, ctx) =>
  svc.designateOfflineDevice(defaultDeps(), toServiceCtx(ctx), input),
);
export const downloadOfflineManifest = callable(
  'boarding-downloadOfflineManifest',
  (input, ctx) => svc.downloadOfflineManifest(defaultDeps(), toServiceCtx(ctx), input),
  USES_QR_KEY,
);
export const syncOfflineEvents = callable('boarding-syncOfflineEvents', (input, ctx) =>
  svc.syncOfflineEvents(defaultDeps(), toServiceCtx(ctx), input),
);
