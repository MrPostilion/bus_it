'use client';
import * as React from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  Collections,
  Subcollections,
  type AuditLogDoc,
  type BookingDoc,
  type BusDoc,
  type CashierShiftDoc,
  type CityDoc,
  type LedgerEntryDoc,
  type OperatorDoc,
  type OperatorEmployeeDoc,
  type OperatorStatus,
  type RouteDoc,
  type SeatLayoutDoc,
  type StationDoc,
  type TicketDoc,
  type TripDoc,
  type TripLocationDoc,
  type TripSeatDoc,
  type TripStatus,
  type UserDoc,
} from '@bus-it/shared';
import { toApiError, type ApiError } from './errors';
import { getFirebase } from './firebase';
import { queryKeys } from './keys';

/**
 * Direct Firestore reads (docs/API_SPECIFICATION.md section 4). Week 1 has no list/get callables:
 * lists are read straight from Firestore, scoped by security rules (staff of that operator by
 * role/operatorId; platform roles read everything). Writes always go through callables.
 *
 * Queries use at most one equality filter plus client-side sorting so they need no composite
 * indexes; the audit viewer uses the documented (field ASC, at DESC) indexes.
 */

const LIST_LIMIT = 500;

async function readList<T>(
  name: string,
  constraints: QueryConstraint[] = [],
  max = LIST_LIMIT,
): Promise<T[]> {
  try {
    const { db } = getFirebase();
    const snap = await getDocs(query(collection(db, name), ...constraints, limit(max)));
    return snap.docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as T);
  } catch (e) {
    throw toApiError(e);
  }
}

async function readOne<T>(name: string, id: string): Promise<T | null> {
  try {
    const { db } = getFirebase();
    const snap = await getDoc(doc(db, name, id));
    return snap.exists() ? ({ ...snap.data(), id: snap.id } as unknown as T) : null;
  } catch (e) {
    throw toApiError(e);
  }
}

type Q<T> = UseQueryResult<T, ApiError>;

const STALE = 15_000;

// ---------------------------------------------------------------- operators

export function useOperators(status?: OperatorStatus | 'ALL'): Q<OperatorDoc[]> {
  const filter = status && status !== 'ALL' ? status : null;
  return useQuery<OperatorDoc[], ApiError>({
    queryKey: [...queryKeys.operators, 'list', filter],
    staleTime: STALE,
    queryFn: async () => {
      const rows = await readList<OperatorDoc>(
        Collections.OPERATORS,
        filter ? [where('status', '==', filter)] : [],
      );
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

export function useOperator(id: string | null | undefined): Q<OperatorDoc | null> {
  return useQuery<OperatorDoc | null, ApiError>({
    queryKey: [...queryKeys.operators, 'one', id],
    enabled: !!id,
    staleTime: STALE,
    queryFn: () => readOne<OperatorDoc>(Collections.OPERATORS, id as string),
  });
}

// ---------------------------------------------------------------- employees

export function useEmployees(operatorId: string | null | undefined): Q<OperatorEmployeeDoc[]> {
  return useQuery<OperatorEmployeeDoc[], ApiError>({
    queryKey: [...queryKeys.employees, 'list', operatorId],
    enabled: !!operatorId,
    staleTime: STALE,
    queryFn: async () => {
      const rows = await readList<OperatorEmployeeDoc>(Collections.OPERATOR_EMPLOYEES, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows.sort((a, b) => a.displayName.localeCompare(b.displayName));
    },
  });
}

/** Platform staff accounts (users with a platform role). */
export function usePlatformUsers(): Q<UserDoc[]> {
  return useQuery<UserDoc[], ApiError>({
    queryKey: [...queryKeys.users, 'platform'],
    staleTime: STALE,
    queryFn: () =>
      readList<UserDoc>(Collections.USERS, [
        where('role', 'in', ['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT']),
      ]),
  });
}

// ---------------------------------------------------------------- reference data

export function useCities(): Q<CityDoc[]> {
  return useQuery<CityDoc[], ApiError>({
    queryKey: [...queryKeys.cities, 'list'],
    staleTime: 60_000,
    queryFn: async () => {
      const rows = await readList<CityDoc>(Collections.CITIES);
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

export interface StationsFilter {
  /** Platform admin: every station. */
  all?: boolean;
  /**
   * Operator view: shared termini (operatorId == null) plus the operator's own stations.
   * Pass the operator's id from the ID token claims.
   */
  operatorId?: string | null;
}

export function useStations(filter: StationsFilter): Q<StationDoc[]> {
  return useQuery<StationDoc[], ApiError>({
    queryKey: [...queryKeys.stations, 'list', filter.all ? 'all' : (filter.operatorId ?? 'none')],
    enabled: !!filter.all || !!filter.operatorId,
    staleTime: STALE,
    queryFn: async () => {
      let rows: StationDoc[];
      if (filter.all) {
        rows = await readList<StationDoc>(Collections.STATIONS);
      } else {
        const [shared, own] = await Promise.all([
          readList<StationDoc>(Collections.STATIONS, [where('operatorId', '==', null)]),
          readList<StationDoc>(Collections.STATIONS, [
            where('operatorId', '==', filter.operatorId as string),
          ]),
        ]);
        rows = [...shared, ...own];
      }
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

// ---------------------------------------------------------------- fleet & routes (tenant data)

export function useSeatLayouts(operatorId: string | null | undefined): Q<SeatLayoutDoc[]> {
  return useQuery<SeatLayoutDoc[], ApiError>({
    queryKey: [...queryKeys.seatLayouts, 'list', operatorId],
    enabled: !!operatorId,
    staleTime: STALE,
    queryFn: async () => {
      const rows = await readList<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows.sort((a, b) => a.name.localeCompare(b.name) || b.version - a.version);
    },
  });
}

export function useSeatLayout(id: string | null | undefined): Q<SeatLayoutDoc | null> {
  return useQuery<SeatLayoutDoc | null, ApiError>({
    queryKey: [...queryKeys.seatLayouts, 'one', id],
    enabled: !!id,
    staleTime: STALE,
    queryFn: () => readOne<SeatLayoutDoc>(Collections.SEAT_LAYOUTS, id as string),
  });
}

export function useBuses(operatorId: string | null | undefined): Q<BusDoc[]> {
  return useQuery<BusDoc[], ApiError>({
    queryKey: [...queryKeys.buses, 'list', operatorId],
    enabled: !!operatorId,
    staleTime: STALE,
    queryFn: async () => {
      const rows = await readList<BusDoc>(Collections.BUSES, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows.sort((a, b) => a.fleetNumber.localeCompare(b.fleetNumber));
    },
  });
}

export function useBus(id: string | null | undefined): Q<BusDoc | null> {
  return useQuery<BusDoc | null, ApiError>({
    queryKey: [...queryKeys.buses, 'one', id],
    enabled: !!id,
    staleTime: STALE,
    queryFn: () => readOne<BusDoc>(Collections.BUSES, id as string),
  });
}

export function useRoutes(operatorId: string | null | undefined): Q<RouteDoc[]> {
  return useQuery<RouteDoc[], ApiError>({
    queryKey: [...queryKeys.routes, 'list', operatorId],
    enabled: !!operatorId,
    staleTime: STALE,
    queryFn: async () => {
      const rows = await readList<RouteDoc>(Collections.ROUTES, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows.sort((a, b) => a.code.localeCompare(b.code));
    },
  });
}

export function useRoute(id: string | null | undefined): Q<RouteDoc | null> {
  return useQuery<RouteDoc | null, ApiError>({
    queryKey: [...queryKeys.routes, 'one', id],
    enabled: !!id,
    staleTime: STALE,
    queryFn: () => readOne<RouteDoc>(Collections.ROUTES, id as string),
  });
}

// ---------------------------------------------------------------- trips (week 2, tenant data)

export interface TripFilters {
  /** Africa/Lusaka service date, YYYY-MM-DD. */
  serviceDate?: string | null;
  routeId?: string | null;
  status?: TripStatus | 'ALL' | null;
}

/**
 * Trips of one operator, newest departure first. One equality filter (`operatorId`) so no
 * composite index is needed; date/route/status are applied client-side over the page.
 */
export function useTrips(
  operatorId: string | null | undefined,
  filters: TripFilters = {},
): Q<TripDoc[]> {
  const { serviceDate = null, routeId = null, status = null } = filters;
  return useQuery<TripDoc[], ApiError>({
    queryKey: [...queryKeys.trips, 'list', operatorId, serviceDate, routeId, status],
    enabled: !!operatorId,
    staleTime: 10_000,
    queryFn: async () => {
      const rows = await readList<TripDoc>(Collections.TRIPS, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows
        .filter((t) => (serviceDate ? t.serviceDate === serviceDate : true))
        .filter((t) => (routeId ? t.routeId === routeId : true))
        .filter((t) => (status && status !== 'ALL' ? t.status === status : true))
        .sort((a, b) => toMillis(b.departureAt) - toMillis(a.departureAt));
    },
  });
}

export function useTrip(id: string | null | undefined): Q<TripDoc | null> {
  return useQuery<TripDoc | null, ApiError>({
    queryKey: [...queryKeys.trips, 'one', id],
    enabled: !!id,
    staleTime: 10_000,
    queryFn: () => readOne<TripDoc>(Collections.TRIPS, id as string),
  });
}

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return new Date(value).getTime();
  if (value && typeof value === 'object' && 'toMillis' in value) {
    return (value as { toMillis(): number }).toMillis();
  }
  return 0;
}

/**
 * Live seat map for one trip (`trips/{tripId}/seats`), readable by anyone when the trip is
 * public and by staff of the operator. The first load is a query; updates arrive through
 * `onSnapshot`, so the map reflects holds, sales and blocks without polling.
 */
export function useTripSeats(tripId: string | null | undefined): Q<TripSeatDoc[]> {
  const qc = useQueryClient();
  const query = useQuery<TripSeatDoc[], ApiError>({
    queryKey: [...queryKeys.tripSeats, tripId],
    enabled: !!tripId,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        const { db } = getFirebase();
        const snap = await getDocs(
          collection(db, Collections.TRIPS, tripId as string, Subcollections.TRIP_SEATS),
        );
        return snap.docs.map((d) => ({ ...d.data(), seatLabel: d.id }) as TripSeatDoc);
      } catch (e) {
        throw toApiError(e);
      }
    },
  });

  React.useEffect(() => {
    if (!tripId) return;
    let unsubscribe: (() => void) | undefined;
    try {
      const { db } = getFirebase();
      unsubscribe = onSnapshot(
        collection(db, Collections.TRIPS, tripId, Subcollections.TRIP_SEATS),
        (snap) => {
          qc.setQueryData(
            [...queryKeys.tripSeats, tripId],
            snap.docs.map((d) => ({ ...d.data(), seatLabel: d.id }) as TripSeatDoc),
          );
        },
        () => {
          // Keep the last good snapshot; the initial query surfaces the error to the user.
        },
      );
    } catch {
      // Firebase not configured yet: the query above already reports the problem.
    }
    return () => unsubscribe?.();
  }, [tripId, qc]);

  return query;
}

/**
 * Latest GPS fix for one trip (`tripLocations/{tripId}`), live via `onSnapshot`. Readable by
 * anyone while the trip is public and by staff of the operator; the doc carries no PII.
 */
export function useTripLocation(tripId: string | null | undefined): Q<TripLocationDoc | null> {
  const qc = useQueryClient();
  const query = useQuery<TripLocationDoc | null, ApiError>({
    queryKey: [...queryKeys.tripLocation, tripId],
    enabled: !!tripId,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        const { db } = getFirebase();
        const snap = await getDoc(doc(db, Collections.TRIP_LOCATIONS, tripId as string));
        return snap.exists() ? (snap.data() as TripLocationDoc) : null;
      } catch (e) {
        throw toApiError(e);
      }
    },
  });

  React.useEffect(() => {
    if (!tripId) return;
    let unsubscribe: (() => void) | undefined;
    try {
      const { db } = getFirebase();
      unsubscribe = onSnapshot(
        doc(db, Collections.TRIP_LOCATIONS, tripId),
        (snap) => {
          qc.setQueryData(
            [...queryKeys.tripLocation, tripId],
            snap.exists() ? (snap.data() as TripLocationDoc) : null,
          );
        },
        () => {
          // Keep the last good fix; the initial query surfaces the error to the user.
        },
      );
    } catch {
      // Firebase not configured yet: the query above already reports the problem.
    }
    return () => unsubscribe?.();
  }, [tripId, qc]);

  return query;
}

export function useCashierShifts(operatorId: string | null | undefined): Q<CashierShiftDoc[]> {
  return useQuery<CashierShiftDoc[], ApiError>({
    queryKey: [...queryKeys.cashierShifts, 'list', operatorId],
    enabled: !!operatorId,
    staleTime: 10_000,
    queryFn: async () => {
      const rows = await readList<CashierShiftDoc>(Collections.CASHIER_SHIFTS, [
        where('operatorId', '==', operatorId as string),
      ]);
      return rows.sort((a, b) => toMillis(b.openedAt) - toMillis(a.openedAt));
    },
  });
}

/**
 * The signed-in agent's open shift, if any. One equality filter (`agentUid`) with the status
 * check applied client-side, so no composite index is required.
 */
export function useAgentOpenShift(agentUid: string | null | undefined): Q<CashierShiftDoc | null> {
  return useQuery<CashierShiftDoc | null, ApiError>({
    queryKey: [...queryKeys.cashierShifts, 'open', agentUid],
    enabled: !!agentUid,
    staleTime: 10_000,
    queryFn: async () => {
      const rows = await readList<CashierShiftDoc>(Collections.CASHIER_SHIFTS, [
        where('agentUid', '==', agentUid as string),
      ]);
      return rows.find((s) => s.status === 'OPEN') ?? null;
    },
  });
}

// ---------------------------------------------------------------- bookings (week 2)

/** Staff read of one booking (rules allow the operator's staff). */
export function useBooking(id: string | null | undefined): Q<BookingDoc | null> {
  return useQuery<BookingDoc | null, ApiError>({
    queryKey: [...queryKeys.bookings, 'one', id],
    enabled: !!id,
    staleTime: 10_000,
    queryFn: () => readOne<BookingDoc>(Collections.BOOKINGS, id as string),
  });
}

/**
 * Tickets for one booking, read by the booking owner (rules: `isOwner('customerUid')`).
 * Used by the digital ticket screen to render each seat's signed QR token.
 */
export function useTicketsForBooking(bookingId: string | null | undefined): Q<TicketDoc[]> {
  return useQuery<TicketDoc[], ApiError>({
    queryKey: [...queryKeys.bookings, 'tickets', bookingId],
    enabled: !!bookingId,
    staleTime: 10_000,
    queryFn: () =>
      readList<TicketDoc>(Collections.TICKETS, [where('bookingId', '==', bookingId as string)]),
  });
}

/**
 * Ledger entries in a business-date range (platform reporting). Read-only; rules allow platform
 * roles to list. Capped so a dashboard never pulls an unbounded collection.
 */
export function useLedgerEntries(
  fromDate: string,
  toDate: string,
  enabled = true,
): Q<LedgerEntryDoc[]> {
  return useQuery<LedgerEntryDoc[], ApiError>({
    queryKey: [...queryKeys.counts, 'ledger', fromDate, toDate],
    enabled,
    staleTime: 60_000,
    queryFn: () =>
      readList<LedgerEntryDoc>(
        Collections.LEDGER_ENTRIES,
        [where('businessDate', '>=', fromDate), where('businessDate', '<=', toDate)],
        2000,
      ),
  });
}

// ---------------------------------------------------------------- audit logs (platform)
export type AuditFilterField =
  'operatorId' | 'actorUid' | 'action' | 'resourceType' | 'crossTenant';

export interface AuditFilter {
  field: AuditFilterField | null;
  value: string | boolean | null;
  pageSize?: number;
}

/**
 * Newest first. One optional equality filter, each backed by a documented index
 * (operatorId|actorUid|action|crossTenant ASC + at DESC; resourceType uses the
 * (resourceType, resourceId, at) index prefix and so needs the Backend to confirm it).
 * Audit docs are never written by clients.
 */
export function useAuditLogs(filter: AuditFilter): Q<AuditLogDoc[]> {
  const pageSize = filter.pageSize ?? 100;
  return useQuery<AuditLogDoc[], ApiError>({
    queryKey: [...queryKeys.auditLogs, 'list', filter.field, filter.value, pageSize],
    staleTime: 10_000,
    queryFn: () =>
      readList<AuditLogDoc>(
        Collections.AUDIT_LOGS,
        [
          ...(filter.field && filter.value !== null && filter.value !== ''
            ? [where(filter.field, '==', filter.value)]
            : []),
          orderBy('at', 'desc'),
        ],
        pageSize,
      ),
  });
}

// ---------------------------------------------------------------- counts (dashboards)

/** Server-side count of a collection with optional equality filters. */
export function useCount(
  name: string,
  filters: readonly (readonly [field: string, value: string | boolean | null])[] = [],
  enabled = true,
): Q<number> {
  return useQuery<number, ApiError>({
    queryKey: [...queryKeys.counts, name, JSON.stringify(filters)],
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      try {
        const { db } = getFirebase();
        const q = query(collection(db, name), ...filters.map(([f, v]) => where(f, '==', v)));
        const snap = await getCountFromServer(q);
        return snap.data().count;
      } catch (e) {
        throw toApiError(e);
      }
    },
  });
}

export { Collections };
