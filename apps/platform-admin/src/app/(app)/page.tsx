'use client';
import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Bus, Building2, Package, Ticket } from 'lucide-react';
import { useAuth, useCallable, useLedgerEntries } from '@bus-it/api-client';
import { formatZmw, lusakaDateKey } from '@bus-it/shared';
import {
  BarChart,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DonutChart,
  PageHeader,
  Skeleton,
  SkeletonBlock,
  StatCard,
} from '@bus-it/ui';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthKey(offset: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return lusakaDateKey(d).slice(0, 7);
}

export default function DashboardPage() {
  const auth = useAuth();
  const dashboard = useCallable('reporting-getPlatformDashboard');
  const refresh = dashboard.mutate;

  const fromDate = `${monthKey(-11)}-01`;
  const toDate = lusakaDateKey(new Date());
  const ledger = useLedgerEntries(fromDate, toDate, auth.status === 'signedIn');

  useEffect(() => {
    if (auth.status !== 'signedIn') return;
    refresh({ fromDate, toDate });
  }, [auth.status, fromDate, toDate, refresh]);

  const d = dashboard.data ?? null;

  const revenue = useMemo(() => {
    const byMonth = new Map<string, number>();
    for (let i = -11; i <= 0; i += 1) byMonth.set(monthKey(i), 0);
    for (const e of ledger.data ?? []) {
      const key = e.businessDate.slice(0, 7);
      if (byMonth.has(key)) byMonth.set(key, (byMonth.get(key) ?? 0) + e.amountMinor);
    }
    return [...byMonth.entries()].map(([key, minor]) => ({
      label: MONTHS[Number(key.slice(5, 7)) - 1] ?? key,
      value: Math.round(minor / 100),
    }));
  }, [ledger.data]);

  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Operators, volume and revenue across every tenant."
        actions={
          <Link href="/operators" className="text-sm font-medium text-leaf-800 underline">
            Manage operators
          </Link>
        }
      />

      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Operators"
            loading={dashboard.isPending && !d}
            value={d ? d.operatorsActive.toLocaleString('en-GB') : '—'}
            hint="Active"
          />
          <StatCard
            label="Buses"
            loading={dashboard.isPending && !d}
            value={d ? d.buses.toLocaleString('en-GB') : '—'}
            hint={d ? `${d.activeTrips} trips running` : undefined}
          />
          <StatCard
            label="Tickets"
            loading={dashboard.isPending && !d}
            value={d ? d.ticketsSold.toLocaleString('en-GB') : '—'}
            hint="In the selected period"
          />
          <StatCard
            label="Parcels"
            loading={dashboard.isPending && !d}
            value={d ? d.parcelVolume.toLocaleString('en-GB') : '—'}
            hint="Registered"
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Platform revenue</CardTitle>
              <span className="text-xs text-muted-foreground">Last 12 months · ZMW</span>
            </CardHeader>
            <CardContent>
              {ledger.isLoading ? (
                <SkeletonBlock lines={4} label="Loading revenue" />
              ) : (
                <BarChart
                  points={revenue}
                  label="Gross ledger volume per month"
                  format={(v) => `K${v.toLocaleString('en-GB')}`}
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payment success rate</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-3">
              {d ? (
                <>
                  <DonutChart
                    percent={d.paymentSuccessRatePct}
                    label="Payment success rate"
                    caption={`${d.failedTransactions} failed transactions`}
                  />
                  <dl className="grid w-full grid-cols-2 gap-2 text-sm">
                    <dt className="text-muted-foreground">Commission</dt>
                    <dd className="text-right tabular-nums">
                      {formatZmw(d.commissionRevenueMinor)}
                    </dd>
                    <dt className="text-muted-foreground">Gross value</dt>
                    <dd className="text-right tabular-nums">
                      {formatZmw(d.grossBookingValueMinor)}
                    </dd>
                  </dl>
                </>
              ) : (
                <Skeleton className="h-32 w-32 rounded-full" />
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Gross booking value"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.grossBookingValueMinor) : '—'}
            hint="Selected period"
          />
          <StatCard
            label="Commission revenue"
            loading={dashboard.isPending && !d}
            value={d ? formatZmw(d.commissionRevenueMinor) : '—'}
            hint="Platform share"
          />
          <StatCard
            label="Failed transactions"
            loading={dashboard.isPending && !d}
            value={d ? d.failedTransactions.toLocaleString('en-GB') : '—'}
            hint="Needs follow-up"
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Quick links</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { href: '/operators', label: 'Operators', icon: Building2 },
              { href: '/tracking', label: 'Fleet map', icon: Bus },
              { href: '/audit', label: 'Audit log', icon: Ticket },
              { href: '/settlements', label: 'Settlements', icon: Package },
            ].map((l) => {
              const Icon = l.icon;
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className="flex items-center gap-2 rounded-md border border-border p-3 text-sm font-medium text-navy-800 hover:border-navy-300"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {l.label}
                </Link>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
