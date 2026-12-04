'use client';
import Link from 'next/link';
import { Collections, useAuth, useCount } from '@bus-it/api-client';
import { Card, CardContent, PageHeader, Skeleton } from '@bus-it/ui';

function Stat({
  label,
  count,
  loading,
  href,
}: {
  label: string;
  count?: number;
  loading: boolean;
  href: string;
}) {
  return (
    <Link href={href} className="rounded-lg">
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
    </Link>
  );
}

export default function DashboardPage() {
  const { operatorId, profile } = useAuth();
  const enabled = !!operatorId;
  const own = (extra: [string, string | boolean | null][] = []) =>
    [['operatorId', operatorId ?? ''], ...extra] as [string, string | boolean | null][];
  const buses = useCount(Collections.BUSES, own(), enabled);
  const routes = useCount(Collections.ROUTES, own(), enabled);
  const layouts = useCount(Collections.SEAT_LAYOUTS, own(), enabled);
  const employees = useCount(Collections.OPERATOR_EMPLOYEES, own(), enabled);
  return (
    <>
      <PageHeader
        title={profile?.operatorName ?? 'Dashboard'}
        description="Fleet, routes, trips and staff at a glance. Bookings and reports arrive in later releases."
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Buses" count={buses.data} loading={buses.isLoading} href="/fleet" />
        <Stat
          label="Seat layouts"
          count={layouts.data}
          loading={layouts.isLoading}
          href="/layouts"
        />
        <Stat label="Routes" count={routes.data} loading={routes.isLoading} href="/routes" />
        <Stat
          label="Employees"
          count={employees.data}
          loading={employees.isLoading}
          href="/employees"
        />
      </div>
    </>
  );
}
