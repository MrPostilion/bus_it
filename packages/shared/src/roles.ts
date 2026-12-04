/**
 * Roles, permissions and the role -> permission map.
 *
 * Custom claims carry only `role`, `operatorId` and `cv` (claims version); permissions are
 * derived server-side from ROLE_PERMISSIONS plus per-user grants/revokes stored on
 * `users/{uid}` (see docs/adr/0005). Claims stay well under the 1000-byte limit.
 */

export const Role = {
  PLATFORM_SUPER_ADMIN: 'PLATFORM_SUPER_ADMIN',
  PLATFORM_SUPPORT: 'PLATFORM_SUPPORT',
  OPERATOR_ADMIN: 'OPERATOR_ADMIN',
  OPERATOR_MANAGER: 'OPERATOR_MANAGER',
  TICKET_AGENT: 'TICKET_AGENT',
  PARCEL_AGENT: 'PARCEL_AGENT',
  DRIVER: 'DRIVER',
  CONDUCTOR: 'CONDUCTOR',
  CUSTOMER: 'CUSTOMER',
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const ROLE_VALUES = Object.values(Role) as [Role, ...Role[]];

export const PLATFORM_ROLES: readonly Role[] = [Role.PLATFORM_SUPER_ADMIN, Role.PLATFORM_SUPPORT];
export const OPERATOR_ROLES: readonly Role[] = [
  Role.OPERATOR_ADMIN,
  Role.OPERATOR_MANAGER,
  Role.TICKET_AGENT,
  Role.PARCEL_AGENT,
  Role.DRIVER,
  Role.CONDUCTOR,
];
export const CREW_ROLES: readonly Role[] = [Role.DRIVER, Role.CONDUCTOR];
/** Roles that must sign in with email+password and a TOTP second factor. */
export const MFA_REQUIRED_ROLES: readonly Role[] = [
  Role.PLATFORM_SUPER_ADMIN,
  Role.PLATFORM_SUPPORT,
  Role.OPERATOR_ADMIN,
  Role.OPERATOR_MANAGER,
];

export const isPlatformRole = (r: Role): boolean => PLATFORM_ROLES.includes(r);
export const isOperatorRole = (r: Role): boolean => OPERATOR_ROLES.includes(r);
export const isCrewRole = (r: Role): boolean => CREW_ROLES.includes(r);
export const requiresMfa = (r: Role): boolean => MFA_REQUIRED_ROLES.includes(r);

/** Format: `<resource>:<action>`. Persisted in user grants/revokes and audit logs. */
export const Permission = {
  // platform / tenancy
  PLATFORM_DASHBOARD_READ: 'platform:dashboard.read',
  PLATFORM_USER_MANAGE: 'platform:user.manage',
  OPERATOR_CREATE: 'operator:create',
  OPERATOR_APPROVE: 'operator:approve',
  OPERATOR_SUSPEND: 'operator:suspend',
  OPERATOR_READ: 'operator:read',
  OPERATOR_UPDATE: 'operator:update',
  COMMISSION_MANAGE: 'commission:manage',
  COMMISSION_READ: 'commission:read',
  // employees
  EMPLOYEE_MANAGE: 'employee:manage',
  EMPLOYEE_READ: 'employee:read',
  // reference data
  CITY_MANAGE: 'city:manage',
  STATION_MANAGE: 'station:manage',
  // fleet & routes
  FLEET_MANAGE: 'fleet:manage',
  FLEET_READ: 'fleet:read',
  ROUTE_MANAGE: 'route:manage',
  ROUTE_READ: 'route:read',
  // trips & inventory
  TRIP_MANAGE: 'trip:manage',
  TRIP_READ: 'trip:read',
  TRIP_OPERATE: 'trip:operate',
  SEAT_BLOCK: 'seat:block',
  // bookings & tickets
  BOOKING_CREATE_ONLINE: 'booking:create.online',
  BOOKING_CREATE_COUNTER: 'booking:create.counter',
  BOOKING_READ: 'booking:read',
  BOOKING_CANCEL: 'booking:cancel',
  TICKET_READ: 'ticket:read',
  TICKET_REPRINT: 'ticket:reprint',
  // payments & cash
  PAYMENT_INITIATE: 'payment:initiate',
  PAYMENT_READ: 'payment:read',
  PAYMENT_CASH_ACCEPT: 'payment:cash.accept',
  PAYMENT_RECONCILE: 'payment:reconcile',
  PAYMENT_EXCEPTION_RESOLVE: 'payment:exception.resolve',
  REFUND_REQUEST: 'refund:request',
  REFUND_APPROVE: 'refund:approve',
  CASHIER_SHIFT_OPERATE: 'cashier:shift.operate',
  CASHIER_SHIFT_RECONCILE: 'cashier:shift.reconcile',
  // boarding & tracking
  BOARDING_SCAN: 'boarding:scan',
  BOARDING_OVERRIDE: 'boarding:override',
  MANIFEST_READ: 'manifest:read',
  OFFLINE_MANIFEST_DOWNLOAD: 'manifest:offline.download',
  TRACKING_PUBLISH: 'tracking:publish',
  TRACKING_READ_FLEET: 'tracking:fleet.read',
  // parcels
  PARCEL_CREATE: 'parcel:create',
  PARCEL_READ: 'parcel:read',
  PARCEL_SCAN: 'parcel:scan',
  PARCEL_COLLECT: 'parcel:collect',
  PARCEL_CANCEL: 'parcel:cancel',
  // reporting, audit, notifications, settlement
  REPORT_READ: 'report:read',
  REPORT_EXPORT: 'report:export',
  SETTLEMENT_MANAGE: 'settlement:manage',
  SETTLEMENT_READ: 'settlement:read',
  AUDIT_READ: 'audit:read',
  NOTIFICATION_MANAGE: 'notification:manage',
  SUPPORT_CASE_MANAGE: 'support:case.manage',
  // self-service
  SELF_PROFILE: 'self:profile',
  SELF_BOOKINGS: 'self:bookings',
} as const;
export type Permission = (typeof Permission)[keyof typeof Permission];
export const PERMISSION_VALUES = Object.values(Permission) as [Permission, ...Permission[]];

const P = Permission;

const OPERATOR_MANAGER_PERMISSIONS: readonly Permission[] = [
  P.OPERATOR_READ,
  P.COMMISSION_READ,
  P.EMPLOYEE_READ,
  P.STATION_MANAGE,
  P.FLEET_MANAGE,
  P.FLEET_READ,
  P.ROUTE_MANAGE,
  P.ROUTE_READ,
  P.TRIP_MANAGE,
  P.TRIP_READ,
  P.SEAT_BLOCK,
  P.BOOKING_CREATE_COUNTER,
  P.BOOKING_READ,
  P.BOOKING_CANCEL,
  P.TICKET_READ,
  P.TICKET_REPRINT,
  P.PAYMENT_INITIATE,
  P.PAYMENT_READ,
  P.REFUND_REQUEST,
  P.CASHIER_SHIFT_RECONCILE,
  P.BOARDING_OVERRIDE,
  P.MANIFEST_READ,
  P.TRACKING_READ_FLEET,
  P.PARCEL_CREATE,
  P.PARCEL_READ,
  P.PARCEL_SCAN,
  P.PARCEL_CANCEL,
  P.REPORT_READ,
  P.REPORT_EXPORT,
  P.SETTLEMENT_READ,
  P.SELF_PROFILE,
];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  [Role.PLATFORM_SUPER_ADMIN]: PERMISSION_VALUES.filter(
    (p) => p !== P.SELF_BOOKINGS && p !== P.TRACKING_PUBLISH && p !== P.BOARDING_SCAN,
  ),
  [Role.PLATFORM_SUPPORT]: [
    P.PLATFORM_DASHBOARD_READ,
    P.OPERATOR_READ,
    P.COMMISSION_READ,
    P.EMPLOYEE_READ,
    P.FLEET_READ,
    P.ROUTE_READ,
    P.TRIP_READ,
    P.BOOKING_READ,
    P.TICKET_READ,
    P.PAYMENT_READ,
    P.REFUND_REQUEST,
    P.MANIFEST_READ,
    P.TRACKING_READ_FLEET,
    P.PARCEL_READ,
    P.REPORT_READ,
    P.SETTLEMENT_READ,
    P.AUDIT_READ,
    P.SUPPORT_CASE_MANAGE,
    P.SELF_PROFILE,
  ],
  [Role.OPERATOR_ADMIN]: [
    ...OPERATOR_MANAGER_PERMISSIONS,
    P.OPERATOR_UPDATE,
    P.EMPLOYEE_MANAGE,
    P.REFUND_APPROVE,
    P.PAYMENT_RECONCILE,
    P.AUDIT_READ,
  ],
  [Role.OPERATOR_MANAGER]: OPERATOR_MANAGER_PERMISSIONS,
  [Role.TICKET_AGENT]: [
    P.TRIP_READ,
    P.ROUTE_READ,
    P.BOOKING_CREATE_COUNTER,
    P.BOOKING_READ,
    P.TICKET_READ,
    P.TICKET_REPRINT,
    P.PAYMENT_INITIATE,
    P.PAYMENT_READ,
    P.PAYMENT_CASH_ACCEPT,
    P.CASHIER_SHIFT_OPERATE,
    P.SELF_PROFILE,
  ],
  [Role.PARCEL_AGENT]: [
    P.TRIP_READ,
    P.ROUTE_READ,
    P.PARCEL_CREATE,
    P.PARCEL_READ,
    P.PARCEL_SCAN,
    P.PARCEL_COLLECT,
    P.PAYMENT_INITIATE,
    P.PAYMENT_READ,
    P.PAYMENT_CASH_ACCEPT,
    P.CASHIER_SHIFT_OPERATE,
    P.SELF_PROFILE,
  ],
  [Role.DRIVER]: [
    P.TRIP_READ,
    P.TRIP_OPERATE,
    P.TRACKING_PUBLISH,
    P.MANIFEST_READ,
    P.PARCEL_READ,
    P.PARCEL_SCAN,
    P.SELF_PROFILE,
  ],
  [Role.CONDUCTOR]: [
    P.TRIP_READ,
    P.TRIP_OPERATE,
    P.TRACKING_PUBLISH,
    P.MANIFEST_READ,
    P.OFFLINE_MANIFEST_DOWNLOAD,
    P.BOARDING_SCAN,
    P.BOARDING_OVERRIDE,
    P.TICKET_READ,
    P.PARCEL_READ,
    P.PARCEL_SCAN,
    P.SELF_PROFILE,
  ],
  [Role.CUSTOMER]: [P.BOOKING_CREATE_ONLINE, P.PAYMENT_INITIATE, P.SELF_PROFILE, P.SELF_BOOKINGS],
};

/** Which roles an actor of a given role may assign to others (employee management). */
export const ASSIGNABLE_ROLES: Readonly<Record<Role, readonly Role[]>> = {
  [Role.PLATFORM_SUPER_ADMIN]: [
    Role.PLATFORM_SUPER_ADMIN,
    Role.PLATFORM_SUPPORT,
    Role.OPERATOR_ADMIN,
    Role.OPERATOR_MANAGER,
    Role.TICKET_AGENT,
    Role.PARCEL_AGENT,
    Role.DRIVER,
    Role.CONDUCTOR,
  ],
  [Role.PLATFORM_SUPPORT]: [],
  [Role.OPERATOR_ADMIN]: [
    Role.OPERATOR_ADMIN,
    Role.OPERATOR_MANAGER,
    Role.TICKET_AGENT,
    Role.PARCEL_AGENT,
    Role.DRIVER,
    Role.CONDUCTOR,
  ],
  [Role.OPERATOR_MANAGER]: [],
  [Role.TICKET_AGENT]: [],
  [Role.PARCEL_AGENT]: [],
  [Role.DRIVER]: [],
  [Role.CONDUCTOR]: [],
  [Role.CUSTOMER]: [],
};

/**
 * Permissions that may never be granted to a role outside its scope via overrides,
 * e.g. an operator employee can never receive platform-wide permissions.
 */
export const PLATFORM_ONLY_PERMISSIONS: readonly Permission[] = [
  P.PLATFORM_DASHBOARD_READ,
  P.PLATFORM_USER_MANAGE,
  P.OPERATOR_CREATE,
  P.OPERATOR_APPROVE,
  P.OPERATOR_SUSPEND,
  P.COMMISSION_MANAGE,
  P.CITY_MANAGE,
  P.SETTLEMENT_MANAGE,
  P.NOTIFICATION_MANAGE,
  P.SUPPORT_CASE_MANAGE,
];

export interface PermissionOverrides {
  grants?: readonly Permission[];
  revokes?: readonly Permission[];
}

/**
 * Effective permissions = role defaults + grants - revokes. Platform-only permissions are
 * stripped from non-platform roles regardless of grants.
 */
export function resolvePermissions(
  role: Role,
  overrides: PermissionOverrides = {},
): Set<Permission> {
  const set = new Set<Permission>(ROLE_PERMISSIONS[role]);
  for (const g of overrides.grants ?? []) set.add(g);
  for (const r of overrides.revokes ?? []) set.delete(r);
  if (!isPlatformRole(role)) {
    for (const p of PLATFORM_ONLY_PERMISSIONS) set.delete(p);
  }
  return set;
}

export function canAssignRole(actor: Role, target: Role): boolean {
  return ASSIGNABLE_ROLES[actor].includes(target);
}

/** Shape of Firebase Auth custom claims set ONLY by backend functions. */
export interface BusItClaims {
  role: Role;
  /** Present for operator roles; absent for platform roles and customers. */
  operatorId?: string;
  /** Claims version; must equal users/{uid}.claimsVersion or the token is stale. */
  cv: number;
}
