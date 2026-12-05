'use client';
import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Bus } from 'lucide-react';
import { useAuth, useCallable } from '@bus-it/api-client';
import { formatZmw, lusakaDateKey } from '@bus-it/shared';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DonutChart,
  LineChart,
  PageHeader,
  Skeleton,
  SkeletonBlock,
  StatCard,
  StatusBadge,
  cn,
} from '@bus-it/ui';

function dayKey(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return lusakaDateKey(d);
}

const shortDay = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

export default function DashboardPage() {
  const { operatorId, profile } = useAuth();
  const dashboard = useCallable('reporting-getOperatorDashboard');
  const sales = useCallable('reporting-getSalesReport');

  const refreshDashboard = dashboard.mutate;
  const refreshSales = sales.mutate;

  useEffect(() => {
    if (!operatorId) return;
    refreshDashboard({});
    refreshSales({
      fromDate: dayKey(-6),
      toDate: dayKey(0),
      page: { pageSize: 100 },
    });
  }, [operatorId, refreshDashboard, refreshSales]);

  const d = dashboard.data ?? null;

  const series = useMemo(() => {
    const rows = sales.data?.rows ?? [];
    const byDay = new Map<string, number>();
    for (let i = -6; i <= 0; i += 1) byDay.set(dayKey(i), 0);
    for (const r of rows) {
      if (byDay.has(r.businessDate)) {
        byDay.set(r.businessDate, (byDay.get(r.businessDate) ?? 0) + r.grossMinor);
      }
    }
    return [...byDay.entries()].map(([date, minor]) => ({
      label: shortDay(date),
      value: Math.round(minor / 100),
    }));
  }, [sales.data]);

  return (
    <>
      <PageHeader
        title={profile?.operatorName ?? 'Dashboard'}
        description={d ? `Operations for ${d.date} (Africa/Lusaka).` : 'Today at a glance.'}
        actions={
          <Link href="/tracking" className="text-sm font-medium text-leaf-800 underline">
            Open fleet map
          </Link>
        }
      />

      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Tickets sold"
            loading={dashboard.isPending && !d}
            value={d ? d.ticketsSold.toLocaleString('en-GB') : '—'}
            hint={d ? `${d.departuresToday} departures today` : undefined}
          />
          <StatCard
            label="Revenue"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.ticketRevenueMinor + d.parcelRevenueMinor) : '—'}
            hint={d ? `Cash ${formatZmw(d.cashMinor)}` : undefined}
          />
          <StatCard
            label="Parcels"
            loading={dashboard.isPending && !d}
            value={
              d ? (d.parcelsInTransit + d.parcelsAwaitingCollection).toLocaleString('en-GB') : '—'
            }
            hint={d ? `${d.parcelsInTransit} in transit` : undefined}
          />
          <StatCard
            label="Occupancy"
            loading={dashboard.isPending && !d}
            value={d ? `${d.occupancyPct}%` : '—'}
            hint={d ? `${d.seatsAvailable} seats open` : undefined}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Sales overview</CardTitle>
              <span className="text-xs text-muted-foreground">Last 7 days · ZMW</span>
            </CardHeader>
            <CardContent>
              {sales.isPending && !sales.data ? (
                <SkeletonBlock lines={4} label="Loading sales" />
              ) : (
                <LineChart
                  points={series}
                  label="Gross sales per day"
                  format={(v) => `K${v.toLocaleString('en-GB')}`}
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Seat occupancy</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-3">
              {d ? (
                <>
                  <DonutChart percent={d.occupancyPct} label="Seat occupancy" caption="Today" />
                  <dl className="grid w-full grid-cols-2 gap-2 text-sm">
                    <dt className="text-muted-foreground">Seats open</dt>
                    <dd className="text-right tabular-nums">{d.seatsAvailable}</dd>
                    <dt className="text-muted-foreground">Pending payments</dt>
                    <dd className="text-right tabular-nums">{d.pendingPayments}</dd>
                  </dl>
                </>
              ) : (
                <Skeleton className="h-32 w-32 rounded-full" />
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Active trips</CardTitle>
            <Link href="/trips" className="text-sm font-medium text-leaf-800 underline">
              All trips
            </Link>
          </CardHeader>
          <CardContent>
            {dashboard.isPending && !d ? (
              <SkeletonBlock lines={3} label="Loading trips" />
            ) : !d || d.boardingProgress.length === 0 ? (
              <p className="text-sm text-muted-foreground">No departures scheduled for today.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {d.boardingProgress.map((t) => {
                  const pct = t.total === 0 ? 0 : Math.round((t.boarded / t.total) * 100);
                  return (
                    <li key={t.tripId} className="flex items-center gap-3 py-2">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy-50 text-navy-700">
                        <Bus className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-sm text-navy-900">{t.tripId}</p>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-navy-100">
                          <div
                            className={cn('h-full rounded-full bg-leaf-700')}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {t.boarded}/{t.total} boarded
                      </span>
                      <StatusBadge status={pct === 100 ? 'COMPLETED' : 'IN_TRANSIT'} />
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Ticket revenue"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.ticketRevenueMinor) : '—'}
            hint="Gross, today"
          />
          <StatCard
            label="Parcel revenue"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.parcelRevenueMinor) : '—'}
            hint="Gross, today"
          />
          <StatCard
            label="Digital vs cash"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.digitalMinor) : '—'}
            hint={d ? `Cash ${formatZmw(d.cashMinor)}` : undefined}
          />
        </div>
      </div>
    </>
  );
}
