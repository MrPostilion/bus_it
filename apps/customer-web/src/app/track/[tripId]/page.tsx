'use client';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Bus, Clock, Gauge, MapPin, Navigation } from 'lucide-react';
import { useTrip, useTripLocation } from '@bus-it/api-client';
import { formatZmw, type TripStatus } from '@bus-it/shared';
import {
  Alert,
  Card,
  CardContent,
  LusakaTime,
  LiveMap,
  SkeletonBlock,
  StatusBadge,
  cn,
} from '@bus-it/ui';
import { CustomerShell } from '@/components/customer-shell';

/** Dev tiles only; a licensed provider is a pilot decision (docs/ROADMAP.md). */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION;

const STEPS = [
  { key: 'DEPARTED', label: 'Departed' },
  { key: 'IN_TRANSIT', label: 'In transit' },
  { key: 'ARRIVING', label: 'Arriving' },
] as const;

function stepIndex(status: TripStatus | undefined): number {
  switch (status) {
    case 'BOARDING':
    case 'SCHEDULED':
      return 0;
    case 'DEPARTED':
    case 'IN_TRANSIT':
      return 1;
    case 'ARRIVED':
    case 'COMPLETED':
      return 2;
    default:
      return 0;
  }
}

/**
 * Public live tracking for one trip (`tripLocations/{tripId}`). The doc is readable while the
 * trip is public and carries no PII. Positions are estimates from the crew device; the ETA is
 * never a guarantee.
 */
export default function TrackTripPage() {
  const params = useParams<{ tripId: string }>();
  const tripId = params.tripId;
  const trip = useTrip(tripId);
  const location = useTripLocation(tripId);

  const fix = location.data ?? null;
  const doc = trip.data ?? null;
  const active = stepIndex(doc?.status as TripStatus | undefined);

  return (
    <CustomerShell>
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-navy-900">Live bus tracking</h1>
          <Link href="/" className="text-sm font-medium text-leaf-800 underline">
            Search trips
          </Link>
        </div>

        {trip.isLoading ? (
          <SkeletonBlock lines={4} label="Loading trip" />
        ) : trip.isError ? (
          <Alert tone="danger" title="Trip unavailable">
            This trip could not be loaded. Check the link or search for the trip again.
          </Alert>
        ) : !doc ? (
          <Alert tone="danger" title="Trip not found">
            No trip matches this link.
          </Alert>
        ) : (
          <>
            <Card className="overflow-hidden">
              <CardContent className="p-0">
                <LiveMap
                  markers={[
                    ...(fix
                      ? [
                          {
                            id: fix.tripId,
                            lat: fix.position.latitude,
                            lng: fix.position.longitude,
                            label: `${doc.busRegistration ?? 'Bus'} position`,
                            tone: 'live' as const,
                          },
                        ]
                      : []),
                  ]}
                  label="Bus position"
                  height={300}
                  {...(TILE_URL ? { tileUrl: TILE_URL } : {})}
                  {...(TILE_ATTRIBUTION ? { attribution: TILE_ATTRIBUTION } : {})}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-navy-50 text-navy-700">
                      <Bus className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-navy-900">
                        {doc.operatorName ?? 'Operator'}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {doc.busRegistration ?? 'Bus to be assigned'}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={doc.status as TripStatus} />
                </div>
                <div className="grid grid-cols-3 divide-x divide-border text-center text-sm">
                  <div className="flex flex-col gap-0.5 p-3">
                    <span className="inline-flex items-center justify-center gap-1 text-xs text-muted-foreground">
                      <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                      Speed
                    </span>
                    <span className="font-semibold tabular-nums">
                      {fix?.speedKph != null ? `${Math.round(fix.speedKph)} km/h` : '—'}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 p-3">
                    <span className="inline-flex items-center justify-center gap-1 text-xs text-muted-foreground">
                      <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                      Remaining
                    </span>
                    <span className="font-semibold tabular-nums">
                      {fix?.distanceRemainingKm != null
                        ? `${Math.round(fix.distanceRemainingKm)} km`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 p-3">
                    <span className="inline-flex items-center justify-center gap-1 text-xs text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      Updated
                    </span>
                    <span className="font-semibold tabular-nums">
                      {fix ? <LusakaTime value={fix.recordedAt} /> : '—'}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex flex-col gap-3">
                <ol className="flex items-center justify-between gap-2">
                  {STEPS.map((s, i) => {
                    const done = i <= active;
                    return (
                      <li key={s.key} className="flex flex-1 flex-col items-center gap-1">
                        <span
                          className={cn(
                            'inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold',
                            done
                              ? 'border-leaf-700 bg-leaf-700 text-white'
                              : 'border-navy-200 bg-white text-navy-400',
                          )}
                          aria-hidden="true"
                        >
                          {i + 1}
                        </span>
                        <span
                          className={cn(
                            'text-xs font-medium',
                            done ? 'text-navy-900' : 'text-muted-foreground',
                          )}
                        >
                          {s.label}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <div className="h-2 overflow-hidden rounded-full bg-navy-100">
                  <div
                    className="h-full rounded-full bg-leaf-700 transition-all"
                    style={{ width: `${((active + 1) / STEPS.length) * 100}%` }}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  {fix?.etaAt ? (
                    <>
                      Estimated arrival <LusakaTime value={fix.etaAt} /> (estimate only)
                    </>
                  ) : (
                    <>Tracking starts when the crew device sends its first fix.</>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <MapPin className="h-4 w-4" aria-hidden="true" />
                    Fare from <span className="tabular-nums">{formatZmw(doc.fromFareMinor)}</span>
                  </span>
                  <Link className="font-medium text-leaf-800 underline" href={`/trips/${doc.id}`}>
                    View seats and book
                  </Link>
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </CustomerShell>
  );
}
