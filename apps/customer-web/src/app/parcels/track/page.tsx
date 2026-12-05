'use client';
import { useState } from 'react';
import { z } from 'zod';
import { CheckCircle2, Circle, Package, Search } from 'lucide-react';
import { useCallable, useTripLocation, type ApiError } from '@bus-it/api-client';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  LiveMap,
  LusakaTime,
  SkeletonBlock,
  StatusBadge,
  cn,
  humanizeEnum,
  useZodForm,
} from '@bus-it/ui';
import { CustomerShell } from '@/components/customer-shell';

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION;

const trackSchema = z.object({
  trackingNumber: z
    .string()
    .trim()
    .min(6, 'Tracking numbers are at least 6 characters')
    .max(32, 'Tracking numbers are at most 32 characters'),
});

/**
 * Public parcel tracking. `parcels-trackParcel` is a PUBLIC callable and returns only status,
 * route and timeline — no sender or recipient details.
 */
export default function ParcelTrackPage() {
  const track = useCallable('parcels-trackParcel');
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(trackSchema, { defaultValues: { trackingNumber: '' } });
  const result = track.data ?? null;
  const live = useTripLocation(result?.liveTripId ?? null);
  const fix = live.data ?? null;

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    track.reset();
    try {
      await track.mutateAsync({ trackingNumber: v.trackingNumber.toUpperCase() });
    } catch (err) {
      setError((err as ApiError).message);
    }
  });

  return (
    <CustomerShell>
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold text-navy-900">Parcel tracking</h1>
          <p className="text-sm text-muted-foreground">
            Enter the tracking number from your receipt to follow the parcel.
          </p>
        </div>

        <Card>
          <CardContent>
            <form
              onSubmit={submit}
              noValidate
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <Field
                label="Tracking number"
                required
                error={form.formState.errors.trackingNumber?.message}
                className="flex-1"
              >
                {(c) => (
                  <Input
                    {...c}
                    autoComplete="off"
                    className="font-mono uppercase tracking-wider"
                    maxLength={32}
                    {...form.register('trackingNumber')}
                  />
                )}
              </Field>
              <Button type="submit" loading={track.isPending}>
                <Search className="h-4 w-4" aria-hidden="true" />
                Track
              </Button>
            </form>
          </CardContent>
        </Card>

        {error ? (
          <Alert tone="danger" title="Parcel not found">
            {error}
          </Alert>
        ) : null}

        {track.isPending ? <SkeletonBlock lines={5} label="Looking up the parcel" /> : null}

        {result ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <CardTitle className="font-mono text-sm">{result.trackingNumber}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {result.originCityName} to {result.destinationCityName} · {result.operatorName}
                  </p>
                </div>
                <StatusBadge status={result.status} label={humanizeEnum(result.status)} />
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col gap-0">
                  {result.events.map((ev, i) => {
                    const last = i === result.events.length - 1;
                    return (
                      <li key={`${ev.status}-${ev.at}`} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <span
                            className={cn(
                              'inline-flex h-6 w-6 items-center justify-center rounded-full',
                              last ? 'bg-leaf-700 text-white' : 'bg-leaf-100 text-leaf-800',
                            )}
                          >
                            {last ? (
                              <Package className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </span>
                          {!last ? <span className="w-px flex-1 bg-leaf-200" /> : null}
                        </div>
                        <div className={cn('pb-4', last && 'pb-0')}>
                          <p className="text-sm font-semibold text-navy-900">
                            {humanizeEnum(ev.status)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {ev.cityName ? `${ev.cityName} · ` : ''}
                            <LusakaTime value={ev.at} />
                          </p>
                        </div>
                      </li>
                    );
                  })}
                  {result.events.length === 0 ? (
                    <li className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Circle className="h-4 w-4" aria-hidden="true" />
                      No events recorded yet.
                    </li>
                  ) : null}
                </ol>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Live position</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {result.liveTripId ? (
                  fix ? (
                    <>
                      <LiveMap
                        markers={[
                          {
                            id: fix.tripId,
                            lat: fix.position.latitude,
                            lng: fix.position.longitude,
                            label: 'Parcel bus position',
                            tone: 'live',
                          },
                        ]}
                        label="Parcel bus position"
                        height={220}
                        {...(TILE_URL ? { tileUrl: TILE_URL } : {})}
                        {...(TILE_ATTRIBUTION ? { attribution: TILE_ATTRIBUTION } : {})}
                      />
                      <p className="text-xs text-muted-foreground">
                        Updated <LusakaTime value={fix.recordedAt} />
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Waiting for the crew device to send a position.
                    </p>
                  )
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Live tracking appears once the parcel is loaded onto a bus.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </main>
    </CustomerShell>
  );
}
