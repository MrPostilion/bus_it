/** Global function options. Imported first by src/index.ts. */
import { setGlobalOptions } from 'firebase-functions/v2';
import { REGION } from './config.js';

setGlobalOptions({
  region: REGION,
  // Pilot-scale caps; protects against runaway cost. Raise per function where needed.
  maxInstances: 10,
  memory: '256MiB',
  timeoutSeconds: 60,
});
