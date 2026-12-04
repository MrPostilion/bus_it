'use client';
import { useState } from 'react';
import { Permission, useAuditLogs, type AuditFilterField } from '@bus-it/api-client';
import type { AuditLogDoc } from '@bus-it/shared';
import {
  Badge,
  DataTable,
  Input,
  LusakaTime,
  PageHeader,
  Select,
  humanizeEnum,
  toDate,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

const FILTERS: { value: AuditFilterField | 'none'; label: string }[] = [
  { value: 'none', label: 'No filter (latest)' },
  { value: 'operatorId', label: 'Operator id' },
  { value: 'actorUid', label: 'Actor uid' },
  { value: 'action', label: 'Action (e.g. operators.approve)' },
  { value: 'crossTenant', label: 'Cross-tenant actions only' },
];

const columns: Column<AuditLogDoc>[] = [
  {
    id: 'at',
    header: 'When (CAT)',
    sortValue: (a) => toDate(a.at)?.getTime() ?? null,
    cell: (a) => <LusakaTime value={a.at} />,
  },
  {
    id: 'action',
    header: 'Action',
    sortValue: (a) => a.action,
    cell: (a) => <code className="text-xs">{a.action}</code>,
  },
  {
    id: 'actor',
    header: 'Actor',
    cell: (a) => (
      <span>
        {humanizeEnum(a.actorRole)}{' '}
        <span className="text-xs text-muted-foreground">{a.actorUid}</span>
      </span>
    ),
  },
  { id: 'resource', header: 'Resource', cell: (a) => `${a.resourceType}/${a.resourceId}` },
  {
    id: 'tenant',
    header: 'Operator',
    cell: (a) => (
      <span>
        {a.operatorId ?? '-'} {a.crossTenant ? <Badge tone="warning">Cross-tenant</Badge> : null}
      </span>
    ),
  },
  { id: 'reason', header: 'Reason', cell: (a) => a.reason ?? '-' },
  {
    id: 'corr',
    header: 'Correlation id',
    cell: (a) => <code className="text-xs">{a.correlationId}</code>,
  },
];

function AuditViewer() {
  const [field, setField] = useState<AuditFilterField | 'none'>('none');
  const [value, setValue] = useState('');
  const q = useAuditLogs({
    field: field === 'none' ? null : field,
    value: field === 'crossTenant' ? true : field === 'none' ? null : value.trim() || null,
  });
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Append-only record of privileged actions, newest first. Times are Africa/Lusaka."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="audit-filter" className="text-sm font-medium">
            Filter by
          </label>
          <Select
            id="audit-filter"
            value={field}
            onChange={(e) => setField(e.target.value as AuditFilterField | 'none')}
            className="w-64"
          >
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>
        {field !== 'none' && field !== 'crossTenant' ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="audit-value" className="text-sm font-medium">
              Value
            </label>
            <Input
              id="audit-value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="w-64"
            />
          </div>
        ) : null}
      </div>
      <DataTable
        caption="Audit log entries"
        columns={columns}
        rows={q.data}
        getRowId={(a) => a.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No audit entries"
        emptyDescription="Nothing matches this filter yet."
      />
    </>
  );
}

export default function AuditPage() {
  return (
    <RequirePermission permission={Permission.AUDIT_READ}>
      <AuditViewer />
    </RequirePermission>
  );
}
