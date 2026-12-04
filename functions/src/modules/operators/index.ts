/**
 * Module: operators (tenancy onboarding, employees, claims). Exported as a group from
 * src/index.ts so deployed names are `operators-<action>`. Only handlers are exported here;
 * other modules call service.ts / employees.ts directly, never the repository.
 */
export * from './handlers.js';
