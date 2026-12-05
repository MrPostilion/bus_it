'use client';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCities, useSearchTrips } from '@bus-it/api-client';
import { MAX_SEATS_PER_BOOKING, formatZmw } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LusakaTime,
  MoneyInput,
  PageHeader,
  Select,
  SkeletonBlock,
  StatusBadge,
  humanizeEnum,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';
import { BusArt } from '@/components/bus-art';

type Sort = 'DEPARTURE' | 'PRICE' | 'DURATION';

function SearchResults() {
  const params = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const date = params.get('date') ?? '';
  const passengers = Math.min(
    MAX_SEATS_PER_BOOKING,
    Math.max(1, Number(params.get('passengers') ?? '1') || 1),
  );

  const cities = useCities();
  const search = useSearchTrips();
  const [operatorIds, setOperatorIds] = useState<string[]>([]);
  const [departAfterLocal, setDepartAfterLocal] = useState('');
  const [departBeforeLocal, setDepartBeforeLocal] = useState('');
  const [maxPriceMinor, setMaxPriceMinor] = useState<number | null>(null);
  const [sort, setSort] = useState<Sort>('DEPARTURE');
  const [known, setKnown] = useState<Record<string, string>>({});
  const runSearch = useRef(search.mutateAsync);
  runSearch.current = search.mutateAsync;

  const filtersKey = JSON.stringify({
    operatorIds,
    departAfterLocal,
    departBeforeLocal,
    maxPriceMinor,
    sort,
  });

  useEffect(() => {
    if (!from || !to || !date) return;
    let cancelled = false;
    void runSearch
      .current({
        fromCityId: from,
        toCityId: to,
        date,
        passengers,
        sort,
        ...(operatorIds.length > 0 ? { operatorIds } : {}),
        ...(departAfterLocal ? { departAfterLocal } : {}),
        ...(departBeforeLocal ? { departBeforeLocal } : {}),
        ...(maxPriceMinor !== null ? { maxPriceMinor } : {}),
      })
      .then((out) => {
        if (cancelled) return;
        setKnown((prev) => {
          const next = { ...prev };
          for (const r of out.results) next[r.operatorId] = r.operatorName;
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // filtersKey captures the filter object; runSearch is a ref.
  }, [from, to, date, passengers, filtersKey]);

  const cityName = useMemo(
    () => new Map((cities.data ?? []).map((c) => [c.id, c.name])),
    [cities.data],
  );
  const label = (id: string): string => {
    const name = cityName.get(id);
    if (name) return name;
    return id
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };
  const results = search.data?.results ?? [];
  const operatorEntries = Object.entries(known);

  const toggleOperator = (id: string) =>
    setOperatorIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const clearFilters = () => {
    setOperatorIds([]);
    setDepartAfterLocal('');
    setDepartBeforeLocal('');
    setMaxPriceMinor(null);
    setSort('DEPARTURE');
  };

  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
        <PageHeader
          title={`${label(from)} to ${label(to)}`}
          description={`${date} - ${passengers} passenger${passengers === 1 ? '' : 's'}. Times shown in Africa/Lusaka (CAT).`}
          actions={
            <Button asChild variant="outline">
              <Link href="/">Change search</Link>
            </Button>
          }
        />

        <Card>
          <CardHeader>
            <CardTitle>Filters</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">Operator</legend>
              {operatorEntries.length === 0 ? (
                <p className="text-xs text-muted-foreground">Operators appear after a search.</p>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {operatorEntries.map(([id, name]) => (
                    <Checkbox
                      key={id}
                      label={name}
                      checked={operatorIds.includes(id)}
                      onChange={() => toggleOperator(id)}
                    />
                  ))}
                </div>
              )}
            </fieldset>
            <Field label="Depart after">
              {(c) => (
                <Input
                  {...c}
                  type="time"
                  value={departAfterLocal}
                  onChange={(e) => setDepartAfterLocal(e.target.value)}
                />
              )}
            </Field>
            <Field label="Depart before">
              {(c) => (
                <Input
                  {...c}
                  type="time"
                  value={departBeforeLocal}
                  onChange={(e) => setDepartBeforeLocal(e.target.value)}
                />
              )}
            </Field>
            <Field label="Max price">
              {(c) => (
                <MoneyInput {...c} valueMinor={maxPriceMinor} onChangeMinor={setMaxPriceMinor} />
              )}
            </Field>
            <Field label="Sort by">
              {(c) => (
                <Select {...c} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {(['DEPARTURE', 'PRICE', 'DURATION'] as const).map((s) => (
                    <option key={s} value={s}>
                      {humanizeEnum(s)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex items-end">
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          </CardContent>
        </Card>

        {search.isPending ? <SkeletonBlock lines={5} label="Searching trips" /> : null}

        {search.error ? (
          <Alert tone="danger" title="Search failed">
            {search.error.message}
          </Alert>
        ) : null}

        {!search.isPending && results.length === 0 ? (
          <EmptyState
            title="No departures found"
            description="Try another date, or relax the filters."
            action={
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : null}

        {results.length > 0 ? (
          <section aria-label="Departures" className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-navy-900">
              {results.length} departure{results.length === 1 ? '' : 's'}
            </h2>
            <ul className="flex flex-col gap-3">
              {results.map((r) => (
                <li key={r.tripId}>
                  <Card>
                    <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
                      <BusArt variant="card" className="h-16 w-24 shrink-0" />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-navy-900">{r.operatorName}</p>
                          <span className="rounded-full bg-leaf-100 px-2 py-0.5 text-[11px] font-semibold text-leaf-800">
                            {r.busType ? humanizeEnum(r.busType) : 'Standard bus'}
                          </span>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {r.boardingStationName} to {r.alightingStationName}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                          <span className="font-medium">
                            <LusakaTime value={r.departureAt} />
                          </span>
                          <span aria-hidden="true" className="text-muted-foreground">
                            →
                          </span>
                          <span className="font-medium">
                            <LusakaTime value={r.arrivalAt} />
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {Math.floor(r.durationMinutes / 60)}h {r.durationMinutes % 60}m
                          </span>
                        </div>
                        {r.amenities.length > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {r.amenities.map(humanizeEnum).join(' · ')}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                        <span className="text-xl font-bold tabular-nums text-navy-900">
                          {formatZmw(r.fareMinor)}
                        </span>
                        <StatusBadge
                          status={r.seatsAvailable > 0 ? 'AVAILABLE' : 'BLOCKED'}
                          label={
                            r.seatsAvailable > 0 ? `${r.seatsAvailable} seats left` : 'Fully booked'
                          }
                        />
                        <Button asChild variant="accent" disabled={r.seatsAvailable === 0}>
                          <Link
                            href={{
                              pathname: `/trips/${r.tripId}`,
                              query: {
                                boardingStopId: r.boardingStopId,
                                alightingStopId: r.alightingStopId,
                                fare: String(r.fareMinor),
                                passengers: String(passengers),
                              },
                            }}
                          >
                            Select
                            <span className="sr-only">
                              {' '}
                              seats on the {r.operatorName} departure
                            </span>
                          </Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <>
          <SiteHeader />
          <main className="mx-auto max-w-5xl px-4 py-6">
            <SkeletonBlock lines={6} label="Loading search" />
          </main>
        </>
      }
    >
      <SearchResults />
    </Suspense>
  );
}
