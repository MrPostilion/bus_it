'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { ArrowLeftRight, Bell, Bus, MapPin, Package, Ticket } from 'lucide-react';
import { useCities } from '@bus-it/api-client';
import { MAX_SEATS_PER_BOOKING } from '@bus-it/shared';
import { Button, Card, CardContent, Field, Input, Select, Skeleton, useZodForm } from '@bus-it/ui';
import { BusArt } from '@/components/bus-art';
import { CustomerShell } from '@/components/customer-shell';
import { lusakaToday } from '@/lib/lusaka';

const searchSchema = z.object({
  fromCityId: z.string().min(1, 'Choose where you are travelling from'),
  toCityId: z.string().min(1, 'Choose where you are going'),
  date: z.iso.date('Choose a travel date'),
  passengers: z.coerce.number().int().min(1).max(MAX_SEATS_PER_BOOKING),
});

const QUICK_ACTIONS = [
  { href: '/bookings', label: 'My tickets', icon: Ticket },
  { href: '/track', label: 'Track bus', icon: Bus },
  { href: '/parcels/track', label: 'Track parcel', icon: Package },
] as const;

export default function HomePage() {
  const router = useRouter();
  const cities = useCities();
  const [swapping, setSwapping] = useState(false);
  const form = useZodForm(searchSchema, {
    defaultValues: { fromCityId: '', toCityId: '', date: lusakaToday(), passengers: 1 },
  });
  const e = form.formState.errors;

  const submit = form.handleSubmit((v) => {
    const params = new URLSearchParams({
      from: v.fromCityId,
      to: v.toCityId,
      date: v.date,
      passengers: String(v.passengers),
    });
    router.push(`/search?${params.toString()}`);
  });

  const swap = () => {
    const from = form.getValues('fromCityId');
    const to = form.getValues('toCityId');
    form.setValue('fromCityId', to, { shouldValidate: false });
    form.setValue('toCityId', from, { shouldValidate: false });
    setSwapping(true);
    window.setTimeout(() => setSwapping(false), 220);
  };

  const cityList = cities.data ?? [];
  const popular = cityList.slice(0, 4);

  return (
    <CustomerShell>
      <main id="main" className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-8">
        <section className="relative -mx-4 overflow-hidden rounded-b-3xl bg-navy-900 px-4 pb-28 pt-4 text-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10">
              <Bell className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium">
              Zambia · ZMW
            </span>
          </div>
          <div className="mx-auto mt-4 grid max-w-5xl items-center gap-2 sm:grid-cols-[1.1fr_1fr]">
            <div className="flex flex-col gap-2">
              <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">
                Travel Smart
                <br />
                Across Zambia
              </h1>
              <p className="max-w-sm text-sm text-navy-100">
                Book tickets, track your bus and send parcels, all in one place.
              </p>
            </div>
            <BusArt variant="hero" className="h-32 w-full sm:h-40" />
          </div>
        </section>

        <Card className="relative z-10 -mt-20 shadow-lg">
          <CardContent className="flex flex-col gap-3">
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
              <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                <Field label="From" required error={e.fromCityId?.message}>
                  {(c) => (
                    <div className="relative">
                      <MapPin
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-leaf-700"
                        aria-hidden="true"
                      />
                      <Select {...c} className="pl-9" {...form.register('fromCityId')}>
                        <option value="">Select city</option>
                        {cityList.map((city) => (
                          <option key={city.id} value={city.id}>
                            {city.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </Field>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={swap}
                  aria-label="Swap origin and destination"
                  className="mb-0.5 self-end"
                >
                  <ArrowLeftRight
                    className={`h-4 w-4 transition-transform ${swapping ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </Button>
                <Field label="To" required error={e.toCityId?.message}>
                  {(c) => (
                    <div className="relative">
                      <MapPin
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-700"
                        aria-hidden="true"
                      />
                      <Select {...c} className="pl-9" {...form.register('toCityId')}>
                        <option value="">Select city</option>
                        {cityList.map((city) => (
                          <option key={city.id} value={city.id}>
                            {city.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Travel date" required error={e.date?.message}>
                  {(c) => <Input {...c} type="date" {...form.register('date')} />}
                </Field>
                <Field label="Passengers" required error={e.passengers?.message}>
                  {(c) => (
                    <Select {...c} {...form.register('passengers')}>
                      {Array.from({ length: MAX_SEATS_PER_BOOKING }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n} passenger{n === 1 ? '' : 's'}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
              <Button type="submit" variant="accent" size="lg" className="w-full">
                Search buses
              </Button>
            </form>
          </CardContent>
        </Card>

        <section aria-label="Quick actions" className="grid grid-cols-3 gap-3">
          {QUICK_ACTIONS.map((a) => {
            const Icon = a.icon;
            return (
              <Link
                key={a.href}
                href={a.href}
                className="flex flex-col items-center gap-2 rounded-lg border border-border bg-white p-3 text-center text-xs font-medium text-navy-800 shadow-sm hover:border-navy-300"
              >
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-navy-50 text-navy-700">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                {a.label}
              </Link>
            );
          })}
        </section>

        <section aria-labelledby="popular" className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 id="popular" className="text-lg font-semibold text-navy-900">
              Popular routes
            </h2>
            <Link href="/search" className="text-sm font-medium text-leaf-800 underline">
              See all
            </Link>
          </div>
          {cities.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          ) : popular.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-white p-4 text-sm text-muted-foreground">
              Routes appear here once cities are configured.
            </p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {popular.map((city, i) => {
                const next = popular[(i + 1) % popular.length];
                if (!next || next.id === city.id) return null;
                return (
                  <li key={city.id}>
                    <Link
                      href={`/search?from=${city.id}&to=${next.id}&date=${lusakaToday()}&passengers=1`}
                      className="flex items-center gap-3 rounded-lg border border-border bg-white p-3 shadow-sm hover:border-navy-300"
                    >
                      <BusArt variant="card" className="h-16 w-24 shrink-0" />
                      <span className="flex flex-col">
                        <span className="text-sm font-semibold text-navy-900">
                          {city.name} to {next.name}
                        </span>
                        <span className="text-xs text-muted-foreground">View departures</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </CustomerShell>
  );
}
