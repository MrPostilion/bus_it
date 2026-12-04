'use client';
import Link from 'next/link';
import { Collections, useAuth, useCount, Permission } from '@bus-it/api-client';
import { OPERATOR_STATUS_VALUES } from '@bus-it/shared';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  Skeleton,
  StatusBadge,
} from '@bus-it/ui';

function Stat({
  label,
  count,
  loading,
  href,
}: {
  label: React.ReactNode;
  count?: number;
  loading: boolean;
  href?: string;
}) {
  const body = (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <div className="text-sm text-muted-foreground">{label}</div>
        {loading ? (
          <Skeleton className="h-8 w-16" />
        ) : (
          <div className="text-3xl font-bold text-navy-900">{count ?? '-'}</div>
        )}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-lg">
      {body}
    </Link>
  ) : (
    body
  );
}

function OperatorStatusStat({ status }: { status: (typeof OPERATOR_STATUS_VALUES)[number] }) {
  const q = useCount(Collections.OPERATORS, [['status', status]]);
  return (
    <Stat
      label={<StatusBadge status={status} />}
      count={q.data}
      loading={q.isLoading}
      href={`/operators?status=${status}`}
    />
  );
}

export default function DashboardPage() {
  const auth = useAuth();
  const canOperators = auth.has(Permission.OPERATOR_READ);
  const cities = useCount(Collections.CITIES);
  const stations = useCount(Collections.STATIONS);
  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Operators, reference data and recent activity."
      />
      <div className="flex flex-col gap-6">
        {canOperators ? (
          <Card>
            <CardHeader>
              <CardTitle>Operators by status</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {OPERATOR_STATUS_VALUES.map((s) => (
                <OperatorStatusStat key={s} status={s} />
              ))}
            </CardContent>
          </Card>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Stat label="Cities" count={cities.data} loading={cities.isLoading} href="/cities" />
          <Stat
            label="Stations"
            count={stations.data}
            loading={stations.isLoading}
            href="/stations"
          />
        </div>
      </div>
    </>
  );
}
