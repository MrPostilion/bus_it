'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import {
  useAuth,
  useBooking,
  useCities,
  useLookupBooking,
  useTrip,
  type ApiError,
} from '@bus-it/api-client';
import {
  Alert,
  BookingReceipt,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  PageHeader,
  SkeletonBlock,
  useZodForm,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';

const lookupSchema = z.object({
  bookingReference: z
    .string()
    .trim()
    .min(6, 'References are at least 6 characters')
    .max(16, 'References are at most 16 characters'),
});

export default function MyBookingPage() {
  const auth = useAuth();
  const cities = useCities();
  const lookup = useLookupBooking();
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(lookupSchema, { defaultValues: { bookingReference: '' } });
  const summary = lookup.data ?? null;
  const booking = useBooking(summary?.bookingId ?? null);
  const trip = useTrip(booking.data?.tripId ?? null);
  const cityName = new Map((cities.data ?? []).map((c) => [c.id, c.name]));

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    lookup.reset();
    try {
      await lookup.mutateAsync({ bookingReference: v.bookingReference.toUpperCase() });
    } catch (err) {
      setError((err as ApiError).message);
    }
  });

  const doc = booking.data;

  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
        <PageHeader
          title="My booking"
          description="Enter your booking reference to see your seats and print the receipt."
        />

        {auth.status === 'signedOut' ? (
          <Alert tone="info" title="Sign in first">
            <p>Booking lookup checks the phone number on the booking.</p>
            <div className="mt-2">
              <Button asChild size="sm">
                <Link href="/sign-in?next=%2Fbookings">Sign in with phone</Link>
              </Button>
            </div>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Reference</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={submit}
              noValidate
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <Field
                label="Booking reference"
                required
                error={form.formState.errors.bookingReference?.message}
                className="flex-1"
              >
                {(c) => (
                  <Input
                    {...c}
                    autoComplete="off"
                    className="font-mono uppercase tracking-wider"
                    maxLength={16}
                    {...form.register('bookingReference')}
                  />
                )}
              </Field>
              <Button
                type="submit"
                loading={lookup.isPending}
                disabled={auth.status !== 'signedIn'}
              >
                Find booking
              </Button>
            </form>
          </CardContent>
        </Card>

        {error ? (
          <Alert tone="danger" title="Booking not found">
            {error}
          </Alert>
        ) : null}

        {summary && booking.isLoading ? <SkeletonBlock lines={5} label="Loading booking" /> : null}

        {summary && booking.error ? (
          <Alert tone="danger" title="Could not load the booking">
            {booking.error.message}
          </Alert>
        ) : null}

        {summary && doc ? (
          <BookingReceipt
            operatorName={trip.data?.operatorName ?? 'Operator'}
            bookingReference={doc.bookingReference}
            status={doc.status}
            routeLabel={`${cityName.get(doc.fromCityId) ?? doc.fromCityId} to ${
              cityName.get(doc.toCityId) ?? doc.toCityId
            }`}
            departureAt={doc.departureAt}
            passengers={doc.passengers.map((p) => ({
              seatLabel: p.seatLabel,
              fullName: p.fullName,
              isChild: p.isChild,
            }))}
            contactName={doc.contact.name}
            contactPhone={doc.contact.phoneE164}
            totalMinor={doc.totalMinor}
            bookingFeeMinor={doc.bookingFeeMinor}
            paymentLabel={doc.status === 'CONFIRMED' ? 'Paid' : doc.status}
            actions={
              <>
                <Button onClick={() => window.print()}>Print receipt</Button>
                {doc.status === 'CONFIRMED' ? (
                  <Button asChild variant="outline">
                    <Link href={`/track/${doc.tripId}`}>Track this trip</Link>
                  </Button>
                ) : null}
              </>
            }
          />
        ) : null}
      </main>
    </>
  );
}
