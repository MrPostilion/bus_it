'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Permission, useAuth, useOperators } from '@bus-it/api-client';
import { OPERATOR_STATUS_VALUES, type OperatorDoc, type OperatorStatus } from '@bus-it/shared';
import {
  Button,
  DataTable,
  Input,
  LusakaTime,
  PageHeader,
  Select,
  StatusBadge,
  humanizeEnum,
  toDate,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

const columns: Column<OperatorDoc>[] = [
  {
    id: 'name',
    header: 'Operator',
    sortValue: (o) => o.name.toLowerCase(),
    cell: (o) => (
      <Link
        href={`/operators/${o.id}`}
        className="font-medium text-navy-800 underline underline-offset-2"
      >
        {o.name}
      </Link>
    ),
  },
  { id: 'slug', header: 'Slug', cell: (o) => o.slug },
  { id: 'contact', header: 'Contact', cell: (o) => `${o.contactEmail} / ${o.contactPhoneE164}` },
  {
    id: 'status',
    header: 'Status',
    sortValue: (o) => o.status,
    cell: (o) => <StatusBadge status={o.status} />,
  },
  {
    id: 'created',
    header: 'Registered',
    sortValue: (o) => toDate(o.createdAt)?.getTime() ?? null,
    cell: (o) => <LusakaTime value={o.createdAt} />,
  },
];

function OperatorsContent() {
  const auth = useAuth();
  const params = useSearchParams();
  const initial = params.get('status');
  const [status, setStatus] = useState<OperatorStatus | 'ALL'>(
    OPERATOR_STATUS_VALUES.includes(initial as OperatorStatus)
      ? (initial as OperatorStatus)
      : 'ALL',
  );
  const [search, setSearch] = useState('');
  const q = useOperators(status);
  const rows = (q.data ?? []).filter((o) =>
    `${o.name} ${o.slug} ${o.contactEmail}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Operators"
        description="Bus companies on the platform."
        actions={
          auth.has(Permission.OPERATOR_CREATE) ? (
            <Button asChild>
              <Link href="/operators/new">Register operator</Link>
            </Button>
          ) : null
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="status-filter" className="text-sm font-medium">
            Status
          </label>
          <Select
            id="status-filter"
            value={status}
            onChange={(e) => setStatus(e.target.value as OperatorStatus | 'ALL')}
            className="w-56"
          >
            <option value="ALL">All statuses</option>
            {OPERATOR_STATUS_VALUES.map((s) => (
              <option key={s} value={s}>
                {humanizeEnum(s)}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="op-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="op-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, slug or email"
            className="w-64"
          />
        </div>
      </div>
      <DataTable
        caption="Operators"
        columns={columns}
        rows={rows}
        getRowId={(o) => o.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No operators found"
        emptyDescription="Try a different status filter, or register a new operator."
      />
    </>
  );
}

export default function OperatorsPage() {
  return (
    <RequirePermission permission={Permission.OPERATOR_READ}>
      <Suspense fallback={null}>
        <OperatorsContent />
      </Suspense>
    </RequirePermission>
  );
}
