'use client';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useTrip, useTripLocation } from '@bus-it/api-client';
import { formatZmw, type TripStatus } from '@bus-it/shared';
import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LusakaTime,
  LiveMap,
  PageHeader,
  SkeletonBlock,
  StatusBadge,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';

/** Dev tiles only; a licensed provider is a Week 4 pilot decision (docs/ROADMAP.md). */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION;

/**
 * Public live tracking for one trip (`tripLocations/{tripId}`). The doc is readable while the
 * trip is public and carries no PII — no passenger, booking or device-owner data is shown.
 * Positions are estimates from the crew device; the ETA is never a guarantee.
 */
export default function TrackTripPage() {
  const params = useParams<{ tripId: string }>();
  const tripId = params.tripId;
  const trip = useTrip(tripId);
  const location = useTripLocation(tripId);

  const fix = location.data ?? null;
  const doc = trip.data ?? null;

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
        <PageHeader
          title="Live tracking"
          description="Position updates come from the crew device and may lag by a minute or two."
        />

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
          <Card>
            <CardHeader>
              <CardTitle>
                {doc.originCityId} → {doc.destinationCityId}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={doc.status as TripStatus} />
                <span className="text-muted-foreground">{doc.busRegistration}</span>
                <span className="text-muted-foreground">
                  Departs <LusakaTime value={doc.departureAt} />
                </span>
              </div>
              <div className="text-muted-foreground">
                Fare from <span className="tabular-nums">{formatZmw(doc.fromFareMinor)}</span>
              </div>
              <Link className="text-primary underline" href={`/trips/${doc.id}`}>
                View seats and book
              </Link>
            </CardContent>
          </Card>
        )}

        {location.isLoading ? (
          <SkeletonBlock lines={3} label="Loading position" />
        ) : !fix ? (
          <Alert title="No position yet">
            The crew has not sent a GPS fix for this trip. Tracking starts when the bus departs.
          </Alert>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Last known position</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <LiveMap
                markers={[
                  {
                    id: fix.tripId,
                    lat: fix.position.latitude,
                    lng: fix.position.longitude,
                    label: `${doc?.busRegistration ?? 'Bus'} position`,
                    tone: 'live',
                  },
                ]}
                label="Bus position"
                height={280}
                {...(TILE_URL ? { tileUrl: TILE_URL } : {})}
                {...(TILE_ATTRIBUTION ? { attribution: TILE_ATTRIBUTION } : {})}
              />
              <div className="tabular-nums">
                {fix.position.latitude.toFixed(5)}, {fix.position.longitude.toFixed(5)}
              </div>
              <div className="text-muted-foreground">
                Updated <LusakaTime value={fix.recordedAt} />
                {fix.speedKph !== null ? ` · ${Math.round(fix.speedKph)} km/h` : null}
              </div>
              {fix.distanceRemainingKm !== null ? (
                <div className="text-muted-foreground">
                  About {Math.round(fix.distanceRemainingKm)} km remaining
                </div>
              ) : null}
              {fix.etaAt ? (
                <div>
                  Estimated arrival <LusakaTime value={fix.etaAt} /> (estimate only)
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
