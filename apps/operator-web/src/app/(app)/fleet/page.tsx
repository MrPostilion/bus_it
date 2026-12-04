'use client';
import Link from 'next/link';
import { Permission, useAuth, useBuses, useSeatLayouts } from '@bus-it/api-client';
import type { BusDoc } from '@bus-it/shared';
import { Button, DataTable, PageHeader, StatusBadge, humanizeEnum, type Column } from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

export default function FleetPage() {
  const { operatorId, has } = useAuth();
  const q = useBuses(operatorId);
  const layouts = useSeatLayouts(operatorId);
  const layoutName = new Map((layouts.data ?? []).map((l) => [l.id, `${l.name} v${l.version}`]));
  const canManage = has(Permission.FLEET_MANAGE);
  const columns: Column<BusDoc>[] = [
    {
      id: 'fleet',
      header: 'Fleet no.',
      sortValue: (b) => b.fleetNumber,
      cell: (b) => <strong>{b.fleetNumber}</strong>,
    },
    {
      id: 'reg',
      header: 'Registration',
      sortValue: (b) => b.registrationNumber,
      cell: (b) => b.registrationNumber,
    },
    {
      id: 'vehicle',
      header: 'Vehicle',
      cell: (b) => `${b.make} ${b.model}${b.year ? ` (${b.year})` : ''}`,
    },
    { id: 'type', header: 'Type', cell: (b) => humanizeEnum(b.busType) },
    {
      id: 'seats',
      header: 'Seats',
      sortValue: (b) => b.seatingCapacity,
      cell: (b) => b.seatingCapacity,
    },
    {
      id: 'layout',
      header: 'Layout',
      cell: (b) => layoutName.get(b.seatLayoutId) ?? b.seatLayoutId,
    },
    {
      id: 'status',
      header: 'Status',
      sortValue: (b) => b.status,
      cell: (b) => <StatusBadge status={b.status} />,
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (b: BusDoc) => (
              <Button asChild size="sm" variant="outline">
                <Link href={`/fleet/${b.id}`}>
                  Manage<span className="sr-only"> {b.fleetNumber}</span>
                </Link>
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <RequirePermission permission={Permission.FLEET_READ}>
      <PageHeader
        title="Fleet"
        description="Your buses."
        actions={
          canManage ? (
            <Button asChild>
              <Link href="/fleet/new">Add bus</Link>
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Buses"
        columns={columns}
        rows={q.data}
        getRowId={(b) => b.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No buses yet"
        emptyDescription="Create a seat layout first, then add your first bus."
        emptyAction={
          canManage ? (
            <Button asChild>
              <Link href="/layouts/new">Create a seat layout</Link>
            </Button>
          ) : undefined
        }
      />
    </RequirePermission>
  );
}
