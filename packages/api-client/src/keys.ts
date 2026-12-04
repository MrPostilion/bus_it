/** Query key roots. Every Firestore read hook keys under one of these so mutations can invalidate by prefix. */
export const queryKeys = {
  profile: ['profile'],
  users: ['fs', 'users'],
  operators: ['fs', 'operators'],
  employees: ['fs', 'employees'],
  cities: ['fs', 'cities'],
  stations: ['fs', 'stations'],
  seatLayouts: ['fs', 'seatLayouts'],
  buses: ['fs', 'buses'],
  routes: ['fs', 'routes'],
  trips: ['fs', 'trips'],
  tripSeats: ['fs', 'tripSeats'],
  seatHolds: ['fs', 'seatHolds'],
  bookings: ['fs', 'bookings'],
  cashierShifts: ['fs', 'cashierShifts'],
  auditLogs: ['fs', 'auditLogs'],
  counts: ['fs', 'counts'],
} as const satisfies Record<string, readonly string[]>;
