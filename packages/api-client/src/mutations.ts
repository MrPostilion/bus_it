'use client';
import {
  useMutation,
  useQueryClient,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query';
import type { CallableInput, CallableOutput } from '@bus-it/shared';
import { callCallable, type WebCallableName } from './call';
import type { ApiError } from './errors';
import { queryKeys } from './keys';

/** Firestore query roots to refetch after each callable succeeds. */
const INVALIDATES: Readonly<Record<WebCallableName, readonly (readonly string[])[]>> = {
  'auth-getMyProfile': [],
  'auth-updateMyProfile': [],
  'auth-createPlatformUser': [queryKeys.users],
  'auth-deactivatePlatformUser': [queryKeys.users],
  'operators-submitApplication': [queryKeys.operators],
  'operators-createOperator': [queryKeys.operators, queryKeys.employees],
  'operators-approveOperator': [queryKeys.operators],
  'operators-suspendOperator': [queryKeys.operators],
  'operators-reactivateOperator': [queryKeys.operators],
  'operators-updateOperator': [queryKeys.operators],
  'operators-inviteEmployee': [queryKeys.employees],
  'operators-updateEmployee': [queryKeys.employees],
  'operators-deactivateEmployee': [queryKeys.employees],
  'operators-reactivateEmployee': [queryKeys.employees],
  'operators-setPermissionOverrides': [queryKeys.employees],
  'routes-upsertCity': [queryKeys.cities],
  'routes-createStation': [queryKeys.stations],
  'routes-updateStation': [queryKeys.stations],
  'routes-createRoute': [queryKeys.routes],
  'routes-updateRoute': [queryKeys.routes],
  'routes-setRouteStatus': [queryKeys.routes],
  'fleet-createSeatLayout': [queryKeys.seatLayouts],
  'fleet-updateSeatLayout': [queryKeys.seatLayouts],
  'fleet-createBus': [queryKeys.buses],
  'fleet-updateBus': [queryKeys.buses],
  'fleet-setBusStatus': [queryKeys.buses],
  // ---- week 2
  'trips-createTrip': [queryKeys.trips],
  'trips-bulkCreateTrips': [queryKeys.trips],
  'trips-updateTrip': [queryKeys.trips],
  'trips-assignResources': [queryKeys.trips],
  'trips-publishTrip': [queryKeys.trips],
  'trips-cancelTrip': [queryKeys.trips],
  'trips-searchTrips': [],
  'inventory-holdSeats': [queryKeys.tripSeats, queryKeys.seatHolds],
  'inventory-releaseHold': [queryKeys.tripSeats, queryKeys.seatHolds],
  'inventory-blockSeats': [queryKeys.tripSeats],
  'bookings-createBooking': [queryKeys.bookings, queryKeys.tripSeats, queryKeys.seatHolds],
  'bookings-createCounterBooking': [
    queryKeys.bookings,
    queryKeys.tripSeats,
    queryKeys.cashierShifts,
  ],
  'bookings-getBooking': [],
  'bookings-lookupBooking': [],
  'bookings-listBookings': [],
  'bookings-cancelBooking': [queryKeys.bookings, queryKeys.tripSeats],
  'payments-openShift': [queryKeys.cashierShifts],
  'payments-closeShift': [queryKeys.cashierShifts],
  'payments-reconcileShift': [queryKeys.cashierShifts],
  // ---- week 4
  'tracking-registerDevice': [],
  'tracking-publishLocations': [queryKeys.tripLocation, queryKeys.fleet],
  'tracking-getFleetOverview': [],
  'trips-startTrip': [queryKeys.trips, queryKeys.fleet],
  'trips-advanceTripStatus': [queryKeys.trips, queryKeys.fleet],
  'trips-completeTrip': [queryKeys.trips, queryKeys.fleet],
  'trips-reportDelay': [queryKeys.trips],
  // ---- week 5
  'parcels-registerParcel': [],
  'parcels-scanParcel': [],
  'parcels-assignToTrip': [],
  'parcels-getTripParcelManifest': [],
  'parcels-trackParcel': [],
  'parcels-collectParcel': [],
  'parcels-resendCollectionOtp': [],
  'parcels-cancelParcel': [],
  // ---- week 6
  'reporting-getOperatorDashboard': [],
  'reporting-getSalesReport': [],
  'reporting-exportReport': [],
  'reporting-getPlatformDashboard': [],
  'reporting-listTransactions': [],
  'reporting-generateSettlement': [],
  'reporting-confirmSettlement': [],
  'payments-setCommissionRule': [],
  'audit-queryAuditLogs': [],
  'audit-createSupportCase': [],
  'notifications-registerPushToken': [],
  'notifications-retryNotification': [],
};

/**
 * Generic mutation for any Week 1/2 callable: validated input, parsed output, ApiError on failure,
 * and affected Firestore lists refetched (audit logs always, since most writes are audited).
 */
export function useCallable<N extends WebCallableName>(
  name: N,
  options: Omit<
    UseMutationOptions<CallableOutput<N>, ApiError, CallableInput<N>>,
    'mutationFn'
  > = {},
): UseMutationResult<CallableOutput<N>, ApiError, CallableInput<N>> {
  const qc = useQueryClient();
  return useMutation<CallableOutput<N>, ApiError, CallableInput<N>>({
    ...options,
    mutationFn: (input) => callCallable(name, input),
    onSuccess: async (data, vars, ctx, meta) => {
      await Promise.all([
        ...INVALIDATES[name].map((key) => qc.invalidateQueries({ queryKey: [...key] })),
        qc.invalidateQueries({ queryKey: [...queryKeys.auditLogs] }),
      ]);
      return options.onSuccess?.(data, vars, ctx, meta);
    },
  });
}

type Opts<N extends WebCallableName> = Parameters<typeof useCallable<N>>[1];

// ---- auth
export const useUpdateMyProfile = (o?: Opts<'auth-updateMyProfile'>) =>
  useCallable('auth-updateMyProfile', o);
export const useCreatePlatformUser = (o?: Opts<'auth-createPlatformUser'>) =>
  useCallable('auth-createPlatformUser', o);
export const useDeactivatePlatformUser = (o?: Opts<'auth-deactivatePlatformUser'>) =>
  useCallable('auth-deactivatePlatformUser', o);
// ---- operators
export const useSubmitOperatorApplication = (o?: Opts<'operators-submitApplication'>) =>
  useCallable('operators-submitApplication', o);
export const useCreateOperator = (o?: Opts<'operators-createOperator'>) =>
  useCallable('operators-createOperator', o);
export const useApproveOperator = (o?: Opts<'operators-approveOperator'>) =>
  useCallable('operators-approveOperator', o);
export const useSuspendOperator = (o?: Opts<'operators-suspendOperator'>) =>
  useCallable('operators-suspendOperator', o);
export const useReactivateOperator = (o?: Opts<'operators-reactivateOperator'>) =>
  useCallable('operators-reactivateOperator', o);
export const useUpdateOperator = (o?: Opts<'operators-updateOperator'>) =>
  useCallable('operators-updateOperator', o);
// ---- employees
export const useInviteEmployee = (o?: Opts<'operators-inviteEmployee'>) =>
  useCallable('operators-inviteEmployee', o);
export const useUpdateEmployee = (o?: Opts<'operators-updateEmployee'>) =>
  useCallable('operators-updateEmployee', o);
export const useDeactivateEmployee = (o?: Opts<'operators-deactivateEmployee'>) =>
  useCallable('operators-deactivateEmployee', o);
export const useReactivateEmployee = (o?: Opts<'operators-reactivateEmployee'>) =>
  useCallable('operators-reactivateEmployee', o);
export const useSetPermissionOverrides = (o?: Opts<'operators-setPermissionOverrides'>) =>
  useCallable('operators-setPermissionOverrides', o);
// ---- cities, stations, routes
export const useUpsertCity = (o?: Opts<'routes-upsertCity'>) => useCallable('routes-upsertCity', o);
export const useCreateStation = (o?: Opts<'routes-createStation'>) =>
  useCallable('routes-createStation', o);
export const useUpdateStation = (o?: Opts<'routes-updateStation'>) =>
  useCallable('routes-updateStation', o);
export const useCreateRoute = (o?: Opts<'routes-createRoute'>) =>
  useCallable('routes-createRoute', o);
export const useUpdateRoute = (o?: Opts<'routes-updateRoute'>) =>
  useCallable('routes-updateRoute', o);
export const useSetRouteStatus = (o?: Opts<'routes-setRouteStatus'>) =>
  useCallable('routes-setRouteStatus', o);
// ---- fleet
export const useCreateSeatLayout = (o?: Opts<'fleet-createSeatLayout'>) =>
  useCallable('fleet-createSeatLayout', o);
export const useUpdateSeatLayout = (o?: Opts<'fleet-updateSeatLayout'>) =>
  useCallable('fleet-updateSeatLayout', o);
export const useCreateBus = (o?: Opts<'fleet-createBus'>) => useCallable('fleet-createBus', o);
export const useUpdateBus = (o?: Opts<'fleet-updateBus'>) => useCallable('fleet-updateBus', o);
export const useSetBusStatus = (o?: Opts<'fleet-setBusStatus'>) =>
  useCallable('fleet-setBusStatus', o);

// ---- week 2: trips
export const useCreateTrip = (o?: Opts<'trips-createTrip'>) => useCallable('trips-createTrip', o);
export const useBulkCreateTrips = (o?: Opts<'trips-bulkCreateTrips'>) =>
  useCallable('trips-bulkCreateTrips', o);
export const useUpdateTrip = (o?: Opts<'trips-updateTrip'>) => useCallable('trips-updateTrip', o);
export const useAssignTripResources = (o?: Opts<'trips-assignResources'>) =>
  useCallable('trips-assignResources', o);
export const usePublishTrip = (o?: Opts<'trips-publishTrip'>) =>
  useCallable('trips-publishTrip', o);
export const useCancelTrip = (o?: Opts<'trips-cancelTrip'>) => useCallable('trips-cancelTrip', o);
export const useSearchTrips = (o?: Opts<'trips-searchTrips'>) =>
  useCallable('trips-searchTrips', o);

// ---- week 2: inventory
export const useHoldSeats = (o?: Opts<'inventory-holdSeats'>) =>
  useCallable('inventory-holdSeats', o);
export const useReleaseHold = (o?: Opts<'inventory-releaseHold'>) =>
  useCallable('inventory-releaseHold', o);
export const useBlockSeats = (o?: Opts<'inventory-blockSeats'>) =>
  useCallable('inventory-blockSeats', o);

// ---- week 2: bookings
export const useCreateBooking = (o?: Opts<'bookings-createBooking'>) =>
  useCallable('bookings-createBooking', o);
export const useCreateCounterBooking = (o?: Opts<'bookings-createCounterBooking'>) =>
  useCallable('bookings-createCounterBooking', o);
export const useLookupBooking = (o?: Opts<'bookings-lookupBooking'>) =>
  useCallable('bookings-lookupBooking', o);
export const useCancelBooking = (o?: Opts<'bookings-cancelBooking'>) =>
  useCallable('bookings-cancelBooking', o);

// ---- week 2: cashier shifts
export const useOpenShift = (o?: Opts<'payments-openShift'>) =>
  useCallable('payments-openShift', o);
export const useCloseShift = (o?: Opts<'payments-closeShift'>) =>
  useCallable('payments-closeShift', o);
export const useReconcileShift = (o?: Opts<'payments-reconcileShift'>) =>
  useCallable('payments-reconcileShift', o);

// ---- week 4: tracking and crew
export const useRegisterDevice = (o?: Opts<'tracking-registerDevice'>) =>
  useCallable('tracking-registerDevice', o);
export const usePublishLocations = (o?: Opts<'tracking-publishLocations'>) =>
  useCallable('tracking-publishLocations', o);
export const useFleetOverview = (o?: Opts<'tracking-getFleetOverview'>) =>
  useCallable('tracking-getFleetOverview', o);
export const useStartTrip = (o?: Opts<'trips-startTrip'>) => useCallable('trips-startTrip', o);
export const useAdvanceTripStatus = (o?: Opts<'trips-advanceTripStatus'>) =>
  useCallable('trips-advanceTripStatus', o);
export const useCompleteTrip = (o?: Opts<'trips-completeTrip'>) =>
  useCallable('trips-completeTrip', o);
export const useReportDelay = (o?: Opts<'trips-reportDelay'>) =>
  useCallable('trips-reportDelay', o);
