/** Callable wrappers for module parcels. */
import { callable } from '../../lib/with-auth.js';
import { QR_SECRETS } from '../../lib/qr.js';
import { defaultDeps, toServiceCtx } from '../../lib/service-kit.js';
import * as svc from './service.js';

/** H11: the parcel label token is signed with the QR key. */
export const registerParcel = callable(
  'parcels-registerParcel',
  (input, ctx) => svc.registerParcel(defaultDeps(), toServiceCtx(ctx), input),
  { secrets: [...QR_SECRETS] },
);
export const scanParcel = callable('parcels-scanParcel', (input, ctx) =>
  svc.scanParcel(defaultDeps(), toServiceCtx(ctx), input),
);
export const assignToTrip = callable('parcels-assignToTrip', (input, ctx) =>
  svc.assignParcelToTrip(defaultDeps(), toServiceCtx(ctx), input),
);
export const getTripParcelManifest = callable('parcels-getTripParcelManifest', (input, ctx) =>
  svc.getTripParcelManifest(defaultDeps(), toServiceCtx(ctx), input),
);
export const trackParcel = callable('parcels-trackParcel', (input) =>
  svc.trackParcel(defaultDeps(), input),
);
export const collectParcel = callable('parcels-collectParcel', (input, ctx) =>
  svc.collectParcel(defaultDeps(), toServiceCtx(ctx), input),
);
export const resendCollectionOtp = callable('parcels-resendCollectionOtp', (input, ctx) =>
  svc.resendCollectionOtp(defaultDeps(), toServiceCtx(ctx), input),
);
export const cancelParcel = callable('parcels-cancelParcel', (input, ctx) =>
  svc.cancelParcel(defaultDeps(), toServiceCtx(ctx), input),
);
