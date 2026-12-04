'use client';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { useCities } from '@bus-it/api-client';
import { MAX_SEATS_PER_BOOKING } from '@bus-it/shared';
import {
  Button,
  Card,
  CardContent,
  Field,
  Input,
  PageHeader,
  Select,
  useZodForm,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';
import { lusakaToday } from '@/lib/lusaka';

const searchSchema = z.object({
  fromCityId: z.string().min(1, 'Choose where you are travelling from'),
  toCityId: z.string().min(1, 'Choose where you are going'),
  date: z.iso.date('Choose a travel date'),
  passengers: z.coerce.number().int().min(1).max(MAX_SEATS_PER_BOOKING),
});

export default function HomePage() {
  const router = useRouter();
  const cities = useCities();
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

  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6">
        <PageHeader
          title="Where are you going?"
          description="Search departures across Zambia, pick your seat and book in minutes."
        />
        <Card>
          <CardContent>
            <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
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
              <div className="sm:col-span-2">
                <Button type="submit" size="lg" className="w-full">
                  Search trips
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <section aria-labelledby="how" className="rounded-lg border border-border bg-white p-4">
          <h2 id="how" className="mb-2 text-base font-semibold text-navy-900">
            How booking works
          </h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-navy-900">
            <li>Search a route and date, then compare departures.</li>
            <li>Pick your seats. They are held for 10 minutes while you finish.</li>
            <li>Sign in with your phone number and confirm your booking.</li>
            <li>Show your booking reference when you board.</li>
          </ol>
        </section>
      </main>
    </>
  );
}
