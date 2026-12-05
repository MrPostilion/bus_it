'use client';
import { useEffect, useMemo, useState } from 'react';
import { useFleetOverview, useOperators, type ApiError } from '@bus-it/api-client';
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
  Select,
  SkeletonBlock,
  StatusBadge,
  type MapMarker,
} from '@bus-it/ui';

/** Dev tiles only; a licensed provider is a Week 4 pilot decision (docs/ROADMAP.md). */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION;

/**
 * Cross-tenant live map. A platform role must pick an operator; the callable audits the
 * cross-tenant read (`targetOperatorId`).
 */
export default function PlatformTrackingPage() {
  const operators = useOperators('ACTIVE');
  const [operatorId, setOperatorId] = useState('');
  const overview = useFleetOverview();

  const refresh = overview.mutate;
  useEffect(() => {
    if (operatorId) refresh({ targetOperatorId: operatorId });
  }, [operatorId, refresh]);

  const vehicles = operatorId ? (overview.data?.vehicles ?? []) : [];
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
    <div className="space-y-6">
      <PageHeader
        title="Live map"
        description="Pick an operator to see its trackable trips. Cross-tenant reads are audited."
        actions={
          <Button
            variant="outline"
            onClick={() => operatorId && refresh({ targetOperatorId: operatorId })}
            disabled={!operatorId || overview.isPending}
          >
            {overview.isPending ? 'Refreshing…' : 'Refresh'}
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Operator</CardTitle>
        </CardHeader>
        <CardContent>
          <Select
            aria-label="Operator"
            value={operatorId}
            onChange={(e) => setOperatorId(e.target.value)}
          >
            <option value="">Select an operator…</option>
            {(operators.data ?? []).map((op) => (
              <option key={op.id} value={op.id}>
                {op.name}
              </option>
            ))}
          </Select>
        </CardContent>
      </Card>

      {overview.isError ? (
        <Alert tone="danger" title="Fleet unavailable">
          {(overview.error as ApiError).message}
        </Alert>
      ) : null}

      {!operatorId ? (
        <Alert title="No operator selected">Choose an operator to load its fleet.</Alert>
      ) : overview.isPending && !overview.data ? (
        <SkeletonBlock lines={6} label="Loading fleet" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                {vehicles.length} active {vehicles.length === 1 ? 'trip' : 'trips'}
                {overview.data ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    generated <LusakaTime value={overview.data.generatedAt} />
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
                      <td className="py-2 pr-4">{v.busRegistration || v.tripId}</td>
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
                        No trackable trips for this operator.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
