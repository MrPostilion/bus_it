/**
 * Module: reporting. See docs/ARCHITECTURE.md (module map) and docs/API_SPECIFICATION.md.
 *
 * Layout (add files as the module is built):
 *   handlers.ts    thin callable/HTTP/trigger wrappers built with lib/callable(); no business logic
 *   service.ts     pure business logic; receives repositories + Clock; unit-tested without Firebase
 *   repository.ts  Firestore access for this module's collections only
 *   index.ts       re-exports handlers; src/index.ts exports it as a group: `export * as reporting from ...`
 *
 * Rule: other modules call this module through service.ts exports, never its repository.
 */
export {};
export * from './handlers.js';
