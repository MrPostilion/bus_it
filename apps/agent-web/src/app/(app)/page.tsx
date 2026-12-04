'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { useCities, useSearchTrips, type ApiError } from '@bus-it/api-client';
import { MAX_SEATS_PER_BOOKING, formatZmw } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  EmptyState,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  Select,
  SkeletonBlock,
  StatusBadge,
  useZodForm,
} from '@bus-it/ui';
import { lusakaToday } from '@/lib/lusaka';

const searchSchema = z.object({
  fromCityId: z.string().min(1, 'Choose a departure city'),
  toCityId: z.string().min(1, 'Choose a destination city'),
  date: z.iso.date('Choose a travel date'),
  passengers: z.coerce.number().int().min(1).max(MAX_SEATS_PER_BOOKING),
});

export default function SellTicketsPage() {
  const cities = useCities();
  const search = useSearchTrips();
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(searchSchema, {
    defaultValues: { fromCityId: '', toCityId: '', date: lusakaToday(), passengers: 1 },
  });
  const e = form.formState.errors;
  const cityName = new Map((cities.data ?? []).map((c) => [c.id, c.name]));

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await search.mutateAsync({
        fromCityId: v.fromCityId,
        toCityId: v.toCityId,
        date: v.date,
        passengers: v.passengers,
        sort: 'DEPARTURE',
      });
    } catch (err) {
      setError((err as ApiError).message);
    }
  });

  const results = search.data?.results ?? [];

  return (
    <>
      <PageHeader
        title="Sell tickets"
        description="Find a departure, pick seats and take payment at the counter."
      />

      <Card className="mb-6">
        <CardContent>
          <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {error ? (
              <div className="sm:col-span-2 lg:col-span-5">
                <Alert tone="danger">{error}</Alert>
              </div>
            ) : null}
            <Field label="From" required error={e.fromCityId?.message}>
              {(c) => (
                <Select {...c} {...form.register('fromCityId')}>
                  <option value="">Select city</option>
                  {(cities.data ?? []).map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="To" required error={e.toCityId?.message}>
              {(c) => (
                <Select {...c} {...form.register('toCityId')}>
                  <option value="">Select city</option>
                  {(cities.data ?? []).map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Travel date" required error={e.date?.message}>
              {(c) => <Input {...c} type="date" {...form.register('date')} />}
            </Field>
            <Field label="Passengers" required error={e.passengers?.message}>
              {(c) => (
                <Select {...c} {...form.register('passengers')}>
                  {Array.from({ length: MAX_SEATS_PER_BOOKING }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex items-end">
              <Button type="submit" loading={search.isPending} className="w-full">
                Search trips
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {search.isPending ? <SkeletonBlock lines={4} label="Searching trips" /> : null}

      {!search.isPending && search.isSuccess && results.length === 0 ? (
        <EmptyState
          title="No bookable trips"
          description="Try another date, or check that the trip has been published by the operator."
        />
      ) : null}

      {results.length > 0 ? (
        <section aria-label="Search results" className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-navy-900">
            {results.length} trip{results.length === 1 ? '' : 's'} on {form.getValues('date')}
          </h2>
          <ul className="flex flex-col gap-3">
            {results.map((r) => (
              <li key={r.tripId}>
                <Card>
                  <CardContent className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <p className="text-sm font-semibold text-navy-900">{r.operatorName}</p>
                      <p className="text-sm">
                        {cityName.get(form.getValues('fromCityId')) ?? r.boardingStationName} to{' '}
                        {cityName.get(form.getValues('toCityId')) ?? r.alightingStationName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {r.boardingStationName} to {r.alightingStationName}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1 text-sm">
                      <span className="font-medium">
                        <LusakaTime value={r.departureAt} />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Arrives <LusakaTime value={r.arrivalAt} /> ({r.durationMinutes} min)
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-lg font-bold tabular-nums text-navy-900">
                        {formatZmw(r.fareMinor)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {r.seatsAvailable} seat{r.seatsAvailable === 1 ? '' : 's'} available
                      </span>
                      <StatusBadge
                        status={r.seatsAvailable > 0 ? 'AVAILABLE' : 'BLOCKED'}
                        label={r.seatsAvailable > 0 ? 'Bookable' : 'Full'}
                      />
                    </div>
                    <Button asChild>
                      <Link
                        href={{
                          pathname: `/trips/${r.tripId}`,
                          query: {
                            boardingStopId: r.boardingStopId,
                            alightingStopId: r.alightingStopId,
                            fare: String(r.fareMinor),
                          },
                        }}
                      >
                        Sell seats
                        <span className="sr-only"> on the {r.operatorName} departure</span>
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
