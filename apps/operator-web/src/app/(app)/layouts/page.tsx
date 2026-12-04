'use client';
import Link from 'next/link';
import { Permission, useAuth, useSeatLayouts } from '@bus-it/api-client';
import type { SeatLayoutDoc } from '@bus-it/shared';
import { Button, DataTable, PageHeader, StatusBadge, type Column } from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

const columns: Column<SeatLayoutDoc>[] = [
  { id: 'name', header: 'Layout', sortValue: (l) => l.name.toLowerCase(), cell: (l) => l.name },
  { id: 'version', header: 'Version', cell: (l) => `v${l.version}` },
  { id: 'grid', header: 'Grid', cell: (l) => `${l.rows} rows x ${l.columns} columns` },
  { id: 'seats', header: 'Seats', sortValue: (l) => l.seatCount, cell: (l) => l.seatCount },
  { id: 'inuse', header: 'In use', cell: (l) => (l.inUse ? 'Yes' : 'No') },
  { id: 'status', header: 'Status', cell: (l) => <StatusBadge status={l.status} /> },
  {
    id: 'actions',
    header: 'Actions',
    cell: (l) => (
      <Button asChild size="sm" variant="outline">
        <Link href={`/layouts/${l.id}`}>
          Edit<span className="sr-only"> {l.name}</span>
        </Link>
      </Button>
    ),
  },
];

export default function LayoutsPage() {
  const { operatorId } = useAuth();
  const q = useSeatLayouts(operatorId);
  return (
    <RequirePermission permission={Permission.FLEET_MANAGE}>
      <PageHeader
        title="Seat layouts"
        description="Reusable bus seat maps. Assign a layout to each bus."
        actions={
          <Button asChild>
            <Link href="/layouts/new">New layout</Link>
          </Button>
        }
      />
      <DataTable
        caption="Seat layouts"
        columns={columns}
        rows={q.data}
        getRowId={(l) => l.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No seat layouts yet"
        emptyDescription="Create a layout, then add buses that use it."
      />
    </RequirePermission>
  );
}
