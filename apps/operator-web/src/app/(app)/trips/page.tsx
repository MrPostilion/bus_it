'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  Permission,
  useAuth,
  useCancelTrip,
  usePublishTrip,
  useRoutes,
  useTrips,
  type ApiError,
} from '@bus-it/api-client';
import { TRIP_STATUS_VALUES, type TripDoc, type TripStatus } from '@bus-it/shared';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  Select,
  StatusBadge,
  humanizeEnum,
  toast,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';
import { lusakaToday } from '@/lib/lusaka';

export default function TripsPage() {
  const { operatorId, has } = useAuth();
  const [serviceDate, setServiceDate] = useState('');
  const [routeId, setRouteId] = useState('');
  const [status, setStatus] = useState<TripStatus | 'ALL'>('ALL');
  const routes = useRoutes(operatorId);
  const trips = useTrips(operatorId, {
    serviceDate: serviceDate || null,
    routeId: routeId || null,
    status,
  });
  const publish = usePublishTrip();
  const cancel = useCancelTrip();
  const [publishTarget, setPublishTarget] = useState<TripDoc | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TripDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canManage = has(Permission.TRIP_MANAGE);
  const routeCode = new Map((routes.data ?? []).map((r) => [r.id, r.code]));

  const columns: Column<TripDoc>[] = [
    {
      id: 'departure',
      header: 'Departs (CAT)',
      sortValue: (t) => String(t.serviceDate),
      cell: (t) => <LusakaTime value={t.departureAt} />,
    },
    {
      id: 'route',
      header: 'Route',
      sortValue: (t) => t.routeCode,
      cell: (t) => (
        <span>
          <strong>{t.routeCode}</strong>
          <span className="block text-xs text-muted-foreground">
            {routeCode.get(t.routeId) ?? t.routeId}
          </span>
        </span>
      ),
    },
    {
      id: 'bus',
      header: 'Bus',
      cell: (t) => t.busRegistration ?? <span className="text-muted-foreground">Unassigned</span>,
    },
    {
      id: 'crew',
      header: 'Crew',
      cell: (t) =>
        t.crewUids.length === 0 ? (
          <span className="text-muted-foreground">Unassigned</span>
        ) : (
          `${t.crewUids.length} assigned`
        ),
    },
    {
      id: 'seats',
      header: 'Seats',
      sortValue: (t) => t.seatsAvailable,
      cell: (t) => (
        <span className="tabular-nums">
          {t.seatsAvailable} / {t.seatCapacity}
        </span>
      ),
    },
    { id: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (t: TripDoc) => (
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/trips/${t.id}`}>
                    Open<span className="sr-only"> trip {t.routeCode}</span>
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/trips/${t.id}/seats`}>
                    Seats<span className="sr-only"> for trip {t.routeCode}</span>
                  </Link>
                </Button>
                {t.status === 'DRAFT' ? (
                  <Button size="sm" onClick={() => setPublishTarget(t)}>
                    Publish<span className="sr-only"> trip {t.routeCode}</span>
                  </Button>
                ) : null}
                {t.status !== 'CANCELLED' && t.status !== 'COMPLETED' ? (
                  <Button size="sm" variant="danger" onClick={() => setCancelTarget(t)}>
                    Cancel<span className="sr-only"> trip {t.routeCode}</span>
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <RequirePermission permission={Permission.TRIP_READ}>
      <PageHeader
        title="Trips"
        description="Scheduled departures. Times are shown in Africa/Lusaka (CAT)."
        actions={
          canManage ? (
            <>
              <Button asChild variant="outline">
                <Link href="/trips/bulk">Bulk create</Link>
              </Button>
              <Button asChild>
                <Link href="/trips/new">New trip</Link>
              </Button>
            </>
          ) : null
        }
      />

      <form
        className="mb-4 grid gap-3 rounded-lg border border-border bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => e.preventDefault()}
        aria-label="Filter trips"
      >
        <Field label="Date">
          {(c) => (
            <Input
              {...c}
              type="date"
              value={serviceDate}
              max={undefined}
              onChange={(e) => setServiceDate(e.target.value)}
            />
          )}
        </Field>
        <Field label="Route">
          {(c) => (
            <Select {...c} value={routeId} onChange={(e) => setRouteId(e.target.value)}>
              <option value="">All routes</option>
              {(routes.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} - {r.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Status">
          {(c) => (
            <Select
              {...c}
              value={status}
              onChange={(e) => setStatus(e.target.value as TripStatus | 'ALL')}
            >
              <option value="ALL">All statuses</option>
              {TRIP_STATUS_VALUES.map((s) => (
                <option key={s} value={s}>
                  {humanizeEnum(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex items-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setServiceDate('');
              setRouteId('');
              setStatus('ALL');
            }}
          >
            Clear filters
          </Button>
          <Button variant="ghost" onClick={() => setServiceDate(lusakaToday())}>
            Today
          </Button>
        </div>
      </form>

      <DataTable
        caption="Trips"
        columns={columns}
        rows={trips.data}
        getRowId={(t) => t.id}
        loading={trips.isLoading}
        error={
          trips.error
            ? { message: trips.error.message, correlationId: trips.error.correlationId }
            : null
        }
        onRetry={() => void trips.refetch()}
        emptyTitle="No trips match these filters"
        emptyDescription="Create a single trip, or schedule a whole month with bulk create."
      />

      <ConfirmDialog
        open={!!publishTarget}
        onOpenChange={(o) => {
          if (!o) {
            setPublishTarget(null);
            setError(null);
          }
        }}
        title={`Publish trip ${publishTarget?.routeCode ?? ''}?`}
        description="Publishing makes the trip bookable online and visible in search."
        confirmLabel="Publish"
        loading={publish.isPending}
        error={error}
        onConfirm={async () => {
          if (!publishTarget) return;
          try {
            await publish.mutateAsync({ tripId: publishTarget.id });
            toast.success('Trip published');
            setPublishTarget(null);
          } catch (e) {
            setError((e as ApiError).message);
          }
        }}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(o) => {
          if (!o) {
            setCancelTarget(null);
            setError(null);
          }
        }}
        title={`Cancel trip ${cancelTarget?.routeCode ?? ''}?`}
        description="Cancelling a trip releases its seats. The reason is recorded in the audit log."
        reasonLabel="Reason for cancelling"
        tone="danger"
        confirmLabel="Cancel trip"
        loading={cancel.isPending}
        error={error}
        onConfirm={async (reason) => {
          if (!cancelTarget) return;
          try {
            await cancel.mutateAsync({ tripId: cancelTarget.id, reason });
            toast.success('Trip cancelled');
            setCancelTarget(null);
          } catch (e) {
            setError((e as ApiError).message);
          }
        }}
      />
    </RequirePermission>
  );
}
