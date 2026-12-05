'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CheckCircle2, Download, MapPin, Ticket as TicketIcon } from 'lucide-react';
import { useBooking, useCities, useTicketsForBooking, useTrip } from '@bus-it/api-client';
import { formatZmw } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  LusakaTime,
  QrCode,
  SkeletonBlock,
  StatusBadge,
} from '@bus-it/ui';
import { CustomerShell } from '@/components/customer-shell';

/**
 * Digital ticket for a confirmed booking: one card per seat with its signed QR token.
 * The token is opaque and carries no PII (ADR 0008); the passenger details sit beside it.
 */
export default function TicketPage() {
  const params = useParams<{ bookingId: string }>();
  const bookingId = params.bookingId;
  const booking = useBooking(bookingId);
  const tickets = useTicketsForBooking(bookingId);
  const trip = useTrip(booking.data?.tripId ?? null);
  const cities = useCities();
  const cityName = new Map((cities.data ?? []).map((c) => [c.id, c.name]));

  const doc = booking.data ?? null;
  const rows = tickets.data ?? [];

  return (
    <CustomerShell>
      <main id="main" className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
        {booking.isLoading ? <SkeletonBlock lines={6} label="Loading ticket" /> : null}

        {booking.error ? (
          <Alert tone="danger" title="Ticket unavailable">
            {booking.error.message}
          </Alert>
        ) : null}

        {!booking.isLoading && !doc ? (
          <Alert tone="danger" title="Booking not found">
            No booking matches this link.{' '}
            <Link className="underline" href="/bookings">
              Look it up by reference
            </Link>
            .
          </Alert>
        ) : null}

        {doc ? (
          <>
            <Card className="overflow-hidden">
              <div className="flex flex-col items-center gap-2 bg-navy-900 px-4 py-6 text-white">
                <CheckCircle2 className="h-10 w-10 text-leaf-400" aria-hidden="true" />
                <h1 className="text-xl font-bold">
                  {doc.status === 'CONFIRMED' ? 'Booking confirmed!' : 'Booking received'}
                </h1>
                <p className="text-sm text-navy-100">
                  {doc.status === 'CONFIRMED'
                    ? 'Your ticket is ready.'
                    : 'Your ticket is issued once payment is confirmed.'}
                </p>
                <div className="mt-2 w-full rounded-lg bg-white/10 px-4 py-2 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-navy-100">
                    Booking reference
                  </p>
                  <p className="font-mono text-lg font-bold tracking-widest">
                    {doc.bookingReference}
                  </p>
                </div>
              </div>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge status={doc.status} />
                  <span className="text-sm text-muted-foreground">
                    {doc.passengers.length} passenger{doc.passengers.length === 1 ? '' : 's'} ·{' '}
                    {formatZmw(doc.totalMinor)}
                  </span>
                </div>

                {tickets.isLoading ? <SkeletonBlock lines={3} label="Loading QR codes" /> : null}

                {!tickets.isLoading && rows.length === 0 ? (
                  <Alert tone="info" title="No ticket issued yet">
                    Tickets appear here after the payment is confirmed.
                  </Alert>
                ) : null}

                <ul className="flex flex-col gap-4">
                  {rows.map((t) => (
                    <li
                      key={t.id}
                      className="flex flex-col items-center gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-start"
                    >
                      {t.qrToken ? (
                        <QrCode
                          value={t.qrToken}
                          size={168}
                          label={`QR code for seat ${t.seatLabel}`}
                          className="shrink-0"
                        />
                      ) : (
                        <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-center text-xs text-muted-foreground">
                          QR code is issued with the ticket
                        </div>
                      )}
                      <dl className="grid w-full grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                        <dt className="text-muted-foreground">Passenger</dt>
                        <dd className="font-medium">{t.passengerName}</dd>
                        <dt className="text-muted-foreground">From</dt>
                        <dd>{t.fromCityName}</dd>
                        <dt className="text-muted-foreground">To</dt>
                        <dd>{t.toCityName}</dd>
                        <dt className="text-muted-foreground">Departure</dt>
                        <dd>
                          <LusakaTime value={t.departureAt} />
                        </dd>
                        <dt className="text-muted-foreground">Seat</dt>
                        <dd className="font-mono font-semibold">{t.seatLabel}</dd>
                        <dt className="text-muted-foreground">Bus</dt>
                        <dd>{t.busRegistration ?? 'To be assigned'}</dd>
                        <dt className="text-muted-foreground">Ticket</dt>
                        <dd className="font-mono text-xs">{t.ticketNumber}</dd>
                      </dl>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => window.print()}>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download PDF
                  </Button>
                  <Button asChild variant="outline">
                    <Link href={`/track/${doc.tripId}`}>
                      <MapPin className="h-4 w-4" aria-hidden="true" />
                      Track this trip
                    </Link>
                  </Button>
                  <Button asChild variant="ghost">
                    <Link href="/bookings">
                      <TicketIcon className="h-4 w-4" aria-hidden="true" />
                      All bookings
                    </Link>
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {trip.data
                    ? `${trip.data.operatorName} · ${cityName.get(doc.fromCityId) ?? doc.fromCityId} to ${
                        cityName.get(doc.toCityId) ?? doc.toCityId
                      }`
                    : null}
                </p>
              </CardContent>
            </Card>
          </>
        ) : null}
      </main>
    </CustomerShell>
  );
}
