'use client';
import { Suspense, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  newIdempotencyKey,
  useAuth,
  useCreateBooking,
  useHoldSeats,
  useReleaseHold,
  useTrip,
  useTripSeats,
  type ApiError,
} from '@bus-it/api-client';
import {
  MAX_SEATS_PER_BOOKING,
  SEAT_HOLD_MAX_TOTAL_MINUTES,
  SEAT_HOLD_MINUTES,
  contactInput,
  formatZmw,
  passengerInput,
  type CallableOutput,
  type SeatStatus,
} from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Countdown,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  SeatMap,
  SkeletonBlock,
  StatusBadge,
  toast,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';

interface PassengerDraft {
  fullName: string;
  phone: string;
  isChild: boolean;
}

function TripBooking() {
  const params = useParams<{ tripId: string }>();
  const search = useSearchParams();
  const tripId = params.tripId;
  const boardingStopId = search.get('boardingStopId') ?? '';
  const alightingStopId = search.get('alightingStopId') ?? '';

  const auth = useAuth();
  const trip = useTrip(tripId);
  const seats = useTripSeats(tripId);
  const holdSeats = useHoldSeats();
  const releaseHold = useReleaseHold();
  const createBooking = useCreateBooking();

  const [selected, setSelected] = useState<string[]>([]);
  const [hold, setHold] = useState<CallableOutput<'inventory-holdSeats'> | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PassengerDraft>>({});
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState(auth.user?.phoneNumber ?? '');
  const [contactEmail, setContactEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const holdKey = useRef(newIdempotencyKey());
  const bookingKey = useRef(newIdempotencyKey());

  const t = trip.data;
  const seatRows = useMemo(
    () =>
      (seats.data ?? []).map((s) => ({
        seatLabel: s.seatLabel,
        row: s.row,
        col: s.col,
        deck: s.deck,
        status: s.status as SeatStatus,
        holdExpiresAt: s.holdExpiresAt,
      })),
    [seats.data],
  );

  const toggleSeat = (seatLabel: string) => {
    setSelected((prev) => {
      if (prev.includes(seatLabel)) return prev.filter((s) => s !== seatLabel);
      if (prev.length >= MAX_SEATS_PER_BOOKING) return prev;
      return [...prev, seatLabel];
    });
  };

  const setDraft = (seatLabel: string, patch: Partial<PassengerDraft>) =>
    setDrafts((d) => ({
      ...d,
      [seatLabel]: { ...(d[seatLabel] ?? { fullName: '', phone: '', isChild: false }), ...patch },
    }));

  const startHold = async () => {
    setError(null);
    if (!auth.user) {
      setError('Sign in with your phone number to hold seats.');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one seat.');
      return;
    }
    try {
      const out = await holdSeats.mutateAsync({
        tripId,
        seatLabels: selected,
        boardingStopId,
        alightingStopId,
        idempotencyKey: holdKey.current,
      });
      setHold(out);
      setExpired(false);
      setDrafts(
        Object.fromEntries(
          out.seatLabels.map((seatLabel) => [
            seatLabel,
            { fullName: '', phone: '', isChild: false },
          ]),
        ),
      );
      toast.success(`Seats held for ${SEAT_HOLD_MINUTES} minutes`);
    } catch (err) {
      setError((err as ApiError).message);
      holdKey.current = newIdempotencyKey();
    }
  };

  const release = async () => {
    if (!hold) return;
    try {
      await releaseHold.mutateAsync({ holdId: hold.holdId });
    } catch {
      // Releasing is best effort; the hold expires on its own.
    }
    setHold(null);
    setSelected([]);
    setDrafts({});
    setExpired(false);
    holdKey.current = newIdempotencyKey();
  };

  const confirm = async () => {
    setError(null);
    if (!hold) return;
    if (expired) {
      setError('The hold has expired. Select seats again.');
      return;
    }
    const passengers = hold.seatLabels.map((seatLabel) => ({
      seatLabel,
      fullName: drafts[seatLabel]?.fullName.trim() ?? '',
      phoneE164: drafts[seatLabel]?.phone.trim() ? drafts[seatLabel]!.phone.trim() : null,
      isChild: drafts[seatLabel]?.isChild ?? false,
    }));
    for (const p of passengers) {
      const parsed = passengerInput.safeParse(p);
      if (!parsed.success) {
        setError(`Seat ${p.seatLabel}: ${parsed.error.issues[0]?.message ?? 'invalid passenger'}`);
        return;
      }
    }
    const contact = contactInput.safeParse({
      name: contactName.trim(),
      phoneE164: contactPhone.trim(),
      email: contactEmail.trim() ? contactEmail.trim() : null,
    });
    if (!contact.success) {
      setError(`Contact: ${contact.error.issues[0]?.message ?? 'invalid contact details'}`);
      return;
    }
    try {
      await createBooking.mutateAsync({
        holdId: hold.holdId,
        passengers,
        contact: contact.data,
        idempotencyKey: bookingKey.current,
      });
      toast.success('Booking confirmed');
      bookingKey.current = newIdempotencyKey();
    } catch (err) {
      setError((err as ApiError).message);
      bookingKey.current = newIdempotencyKey();
    }
  };

  if (trip.isLoading) {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-5xl px-4 py-6">
          <SkeletonBlock lines={6} label="Loading trip" />
        </main>
      </>
    );
  }
  if (trip.error || !t) {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-5xl px-4 py-6">
          <Alert tone="danger" title="Trip not available">
            {trip.error?.message ?? 'That trip could not be found.'}
          </Alert>
        </main>
      </>
    );
  }

  const booking = createBooking.data;

  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
        <PageHeader
          title={`${t.stops[0]?.cityName ?? ''} to ${t.stops[t.stops.length - 1]?.cityName ?? ''}`}
          description={
            <span className="inline-flex flex-wrap items-center gap-2">
              {t.operatorName} - <LusakaTime value={t.departureAt} />
              <StatusBadge status={t.status} />
            </span>
          }
          actions={
            <Button asChild variant="outline">
              <Link href="/">Back to search</Link>
            </Button>
          }
        />

        {booking ? (
          <Card>
            <CardHeader>
              <CardTitle>Booking confirmed</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm">Keep this reference to retrieve your booking.</p>
              <p className="font-mono text-2xl font-bold tracking-wider text-navy-900">
                {booking.bookingReference}
              </p>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <StatusBadge status={booking.status} />
                </dd>
                <dt className="text-muted-foreground">Total</dt>
                <dd className="tabular-nums">{formatZmw(booking.totalMinor)}</dd>
                <dt className="text-muted-foreground">Tickets</dt>
                <dd className="tabular-nums">{booking.ticketIds.length}</dd>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href="/bookings">Retrieve my booking</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/">Book another trip</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <Card>
              <CardHeader>
                <CardTitle>Choose seats</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Up to {MAX_SEATS_PER_BOOKING} seats. Seats are held for {SEAT_HOLD_MINUTES}{' '}
                  minutes (never more than {SEAT_HOLD_MAX_TOTAL_MINUTES} minutes in total).
                </p>
              </CardHeader>
              <CardContent>
                {seats.isLoading ? (
                  <SkeletonBlock lines={6} label="Loading seat map" />
                ) : seats.error ? (
                  <Alert tone="danger" title="Could not load seats">
                    {seats.error.message}
                  </Alert>
                ) : (
                  <SeatMap
                    seats={seatRows}
                    selected={hold ? hold.seatLabels : selected}
                    {...(hold ? {} : { onToggle: toggleSeat })}
                    maxSelectable={MAX_SEATS_PER_BOOKING}
                    label="Seat map for this trip"
                    busy={holdSeats.isPending}
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{hold ? 'Passenger details' : 'Your seats'}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {error ? <Alert tone="danger">{error}</Alert> : null}

                {!hold ? (
                  <>
                    <p className="text-sm">
                      Selected:{' '}
                      <span className="font-semibold tabular-nums">
                        {selected.length === 0 ? 'none' : selected.join(', ')}
                      </span>
                    </p>
                    {!auth.user ? (
                      <Alert tone="info" title="Sign in to continue">
                        <p>We send a one-time code to your phone to confirm the booking.</p>
                        <div className="mt-2">
                          <Button asChild size="sm">
                            <Link href="/sign-in">Sign in with phone</Link>
                          </Button>
                        </div>
                      </Alert>
                    ) : null}
                    <Button
                      onClick={() => void startHold()}
                      loading={holdSeats.isPending}
                      disabled={selected.length === 0 || !auth.user}
                    >
                      Hold {selected.length || ''} seat{selected.length === 1 ? '' : 's'}
                    </Button>
                  </>
                ) : (
                  <>
                    <Countdown
                      target={hold.expiresAt}
                      label="Hold expires in"
                      onExpire={() => setExpired(true)}
                    />
                    {expired ? (
                      <Alert tone="danger" title="Hold expired">
                        The seats were released. Select seats again to continue.
                      </Alert>
                    ) : null}
                    <ol className="flex flex-col gap-3">
                      {hold.seatLabels.map((seatLabel) => {
                        const d = drafts[seatLabel] ?? {
                          fullName: '',
                          phone: '',
                          isChild: false,
                        };
                        return (
                          <li key={seatLabel} className="rounded-md border border-border p-3">
                            <p className="mb-2 text-sm font-semibold text-navy-900">
                              Seat <span className="font-mono">{seatLabel}</span>
                            </p>
                            <div className="flex flex-col gap-2">
                              <Field label={`Passenger name for seat ${seatLabel}`} required>
                                {(c) => (
                                  <Input
                                    {...c}
                                    value={d.fullName}
                                    maxLength={100}
                                    onChange={(ev) =>
                                      setDraft(seatLabel, { fullName: ev.target.value })
                                    }
                                  />
                                )}
                              </Field>
                              <Field label="Phone (optional)" hint="E.164, e.g. +260971234567">
                                {(c) => (
                                  <Input
                                    {...c}
                                    value={d.phone}
                                    inputMode="tel"
                                    onChange={(ev) =>
                                      setDraft(seatLabel, { phone: ev.target.value })
                                    }
                                  />
                                )}
                              </Field>
                              <Checkbox
                                label="Child fare"
                                checked={d.isChild}
                                onChange={(ev) =>
                                  setDraft(seatLabel, { isChild: ev.target.checked })
                                }
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ol>

                    <fieldset className="flex flex-col gap-2">
                      <legend className="text-sm font-semibold text-navy-900">Contact</legend>
                      <Field label="Contact name" required>
                        {(c) => (
                          <Input
                            {...c}
                            value={contactName}
                            maxLength={100}
                            onChange={(ev) => setContactName(ev.target.value)}
                          />
                        )}
                      </Field>
                      <Field
                        label="Contact phone"
                        required
                        hint="Must be the number you signed in with."
                      >
                        {(c) => (
                          <Input
                            {...c}
                            value={contactPhone}
                            inputMode="tel"
                            onChange={(ev) => setContactPhone(ev.target.value)}
                          />
                        )}
                      </Field>
                      <Field label="Email (optional)">
                        {(c) => (
                          <Input
                            {...c}
                            type="email"
                            value={contactEmail}
                            onChange={(ev) => setContactEmail(ev.target.value)}
                          />
                        )}
                      </Field>
                    </fieldset>

                    <div className="rounded-md bg-muted p-3 text-sm">
                      <div className="flex justify-between">
                        <span>Fare per seat</span>
                        <span className="tabular-nums">{formatZmw(hold.fareMinorPerSeat)}</span>
                      </div>
                      <div className="mt-1 flex justify-between border-t border-border pt-1 text-base font-bold">
                        <span>Total</span>
                        <span className="tabular-nums">{formatZmw(hold.subtotalMinor)}</span>
                      </div>
                    </div>

                    <Button
                      onClick={() => void confirm()}
                      loading={createBooking.isPending}
                      disabled={expired}
                    >
                      Confirm booking
                    </Button>
                    <Button variant="outline" onClick={() => void release()}>
                      Release hold
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </main>
    </>
  );
}

export default function TripPage() {
  return (
    <Suspense
      fallback={
        <>
          <SiteHeader />
          <main className="mx-auto max-w-5xl px-4 py-6">
            <SkeletonBlock lines={6} label="Loading" />
          </main>
        </>
      }
    >
      <TripBooking />
    </Suspense>
  );
}
