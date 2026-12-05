'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth, useFleetOverview, type ApiError } from '@bus-it/api-client';
import { Permission } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LiveMap,
  LusakaTime,
  PageHeader,
  SkeletonBlock,
  StatusBadge,
  humanizeEnum,
  type MapMarker,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

/** Dev tiles only; a licensed provider is a Week 4 pilot decision (docs/ROADMAP.md). */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION;

/** Live fleet map: every trackable trip in the tenant with its latest GPS fix (FR-TRK-005). */
export default function TrackingPage() {
  const { has } = useAuth();
  const overview = useFleetOverview();
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  const refresh = overview.mutate;
  useEffect(() => {
    refresh({});
  }, [refresh]);

  useEffect(() => {
    if (overview.data) setLastRefresh(new Date());
  }, [overview.data]);

  const vehicles = overview.data?.vehicles ?? [];
  const markers = useMemo<MapMarker[]>(
    () =>
      vehicles
        .filter((v) => v.lat !== null && v.lng !== null)
        .map((v) => ({
          id: v.tripId,
          lat: v.lat as number,
          lng: v.lng as number,
          label: `${v.busRegistration || v.tripId} · ${v.originCityId} → ${v.destinationCityId}`,
          tone: v.stale ? 'idle' : 'live',
        })),
    [vehicles],
  );

  return (
    <RequirePermission permission={Permission.TRACKING_READ_FLEET}>
      <div className="space-y-6">
        <PageHeader
          title="Live map"
          description="Positions come from crew devices and can lag by a minute or two. Grey markers have no recent fix."
          actions={
            <Button variant="outline" onClick={() => refresh({})} disabled={overview.isPending}>
              {overview.isPending ? 'Refreshing…' : 'Refresh'}
            </Button>
          }
        />

        {overview.isError ? (
          <Alert tone="danger" title="Fleet unavailable">
            {(overview.error as ApiError).message}
          </Alert>
        ) : null}

        {overview.isPending && !overview.data ? (
          <SkeletonBlock lines={6} label="Loading fleet" />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>
                {vehicles.length} active {vehicles.length === 1 ? 'trip' : 'trips'}
                {lastRefresh ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    updated <LusakaTime value={lastRefresh} />
                  </span>
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <LiveMap
                markers={markers}
                label="Live fleet map"
                height={420}
                {...(TILE_URL ? { tileUrl: TILE_URL } : {})}
                {...(TILE_ATTRIBUTION ? { attribution: TILE_ATTRIBUTION } : {})}
              />
              {markers.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  No trip has reported a position yet.
                </p>
              ) : null}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Vehicles</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-medium">Bus</th>
                  <th className="py-2 pr-4 font-medium">Route</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Speed</th>
                  <th className="py-2 pr-4 font-medium">Last fix</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((v) => (
                  <tr key={v.tripId} className="border-t">
                    <td className="py-2 pr-4">
                      <Link className="text-primary underline" href={`/trips/${v.tripId}`}>
                        {v.busRegistration || v.tripId}
                      </Link>
                    </td>
                    <td className="py-2 pr-4">
                      {v.originCityId} → {v.destinationCityId}
                    </td>
                    <td className="py-2 pr-4">
                      <StatusBadge status={v.status} />
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {v.speedKph === null ? '—' : `${Math.round(v.speedKph)} km/h`}
                    </td>
                    <td className="py-2 pr-4">
                      {v.recordedAt ? (
                        <span className={v.stale ? 'text-muted-foreground' : ''}>
                          <LusakaTime value={v.recordedAt} />
                          {v.stale ? ' (stale)' : ''}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">No signal</span>
                      )}
                    </td>
                  </tr>
                ))}
                {vehicles.length === 0 ? (
                  <tr>
                    <td className="py-3 text-muted-foreground" colSpan={5}>
                      No trackable trips. A trip appears here once it is boarding or in transit.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </CardContent>
        </Card>

        {has(Permission.TRIP_OPERATE) ? (
          <p className="text-sm text-muted-foreground">
            Crew actions ({humanizeEnum('TRIP_OPERATE')}) run from the crew app.
          </p>
        ) : null}
      </div>
    </RequirePermission>
  );
}
