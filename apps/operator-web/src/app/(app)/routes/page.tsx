'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  Permission,
  useAuth,
  useCities,
  useRoutes,
  useSetRouteStatus,
  type ApiError,
} from '@bus-it/api-client';
import { formatZmw, type RouteDoc } from '@bus-it/shared';
import {
  Button,
  ConfirmDialog,
  DataTable,
  PageHeader,
  StatusBadge,
  toast,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

export default function RoutesPage() {
  const { operatorId, has } = useAuth();
  const q = useRoutes(operatorId);
  const cities = useCities();
  const setStatus = useSetRouteStatus();
  const [target, setTarget] = useState<RouteDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const city = new Map((cities.data ?? []).map((c) => [c.id, c.name]));
  const canManage = has(Permission.ROUTE_MANAGE);
  const through = (r: RouteDoc) => {
    const first = r.stops[0];
    const last = r.stops[r.stops.length - 1];
    return first && last
      ? r.fares.find((f) => f.fromStopId === first.stopId && f.toStopId === last.stopId)
      : undefined;
  };

  const columns: Column<RouteDoc>[] = [
    {
      id: 'code',
      header: 'Code',
      sortValue: (r) => r.code,
      cell: (r) => <strong>{r.code}</strong>,
    },
    { id: 'name', header: 'Name', cell: (r) => r.name },
    {
      id: 'path',
      header: 'Origin to destination',
      cell: (r) =>
        `${city.get(r.originCityId) ?? r.originCityId} to ${city.get(r.destinationCityId) ?? r.destinationCityId}`,
    },
    { id: 'stops', header: 'Stops', sortValue: (r) => r.stops.length, cell: (r) => r.stops.length },
    {
      id: 'dist',
      header: 'Distance',
      sortValue: (r) => r.distanceKm,
      cell: (r) => `${r.distanceKm} km`,
    },
    {
      id: 'dur',
      header: 'Duration',
      sortValue: (r) => r.durationMinutes,
      cell: (r) => `${Math.floor(r.durationMinutes / 60)} h ${r.durationMinutes % 60} min`,
    },
    {
      id: 'fare',
      header: 'Full fare',
      cell: (r) => {
        const f = through(r);
        return f ? formatZmw(f.amountMinor) : '-';
      },
    },
    { id: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (r: RouteDoc) => (
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/routes/${r.id}`}>
                    Edit<span className="sr-only"> {r.code}</span>
                  </Link>
                </Button>
                <Button size="sm" variant="outline" onClick={() => setTarget(r)}>
                  {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  <span className="sr-only"> {r.code}</span>
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const deactivating = target?.status === 'ACTIVE';
  return (
    <RequirePermission permission={Permission.ROUTE_READ}>
      <PageHeader
        title="Routes"
        description="Stops, timings and fares for the journeys you operate."
        actions={
          canManage ? (
            <Button asChild>
              <Link href="/routes/new">New route</Link>
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Routes"
        columns={columns}
        rows={q.data}
        getRowId={(r) => r.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No routes yet"
        emptyDescription="Add stations first, then create a route with stops and fares."
      />
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => {
          if (!o) {
            setTarget(null);
            setError(null);
          }
        }}
        title={`${deactivating ? 'Deactivate' : 'Activate'} route ${target?.code ?? ''}?`}
        description={
          deactivating
            ? 'New trips cannot be created on an inactive route.'
            : 'The route can be used for new trips again.'
        }
        reasonLabel="Reason"
        tone={deactivating ? 'danger' : 'default'}
        confirmLabel={deactivating ? 'Deactivate' : 'Activate'}
        loading={setStatus.isPending}
        error={error}
        onConfirm={async (reason) => {
          if (!target) return;
          try {
            await setStatus.mutateAsync({
              routeId: target.id,
              status: deactivating ? 'INACTIVE' : 'ACTIVE',
              reason,
            });
            toast.success('Route status updated');
            setTarget(null);
          } catch (e) {
            setError((e as ApiError).message);
          }
        }}
      />
    </RequirePermission>
  );
}
