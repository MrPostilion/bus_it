'use client';
import { Suspense, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  newIdempotencyKey,
  useAgentOpenShift,
  useAuth,
  useCreateCounterBooking,
  useTrip,
  useTripSeats,
  type ApiError,
} from '@bus-it/api-client';
import {
  MAX_SEATS_PER_BOOKING,
  addMinor,
  contactInput,
  formatZmw,
  multiplyMinor,
  passengerInput,
  subtractMinor,
  type SeatStatus,
} from '@bus-it/shared';
import {
  Alert,
  BookingReceipt,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  Input,
  LusakaTime,
  MoneyInput,
  PageHeader,
  SeatMap,
  SkeletonBlock,
  StatusBadge,
  toast,
} from '@bus-it/ui';

interface PassengerDraft {
  fullName: string;
  phone: string;
  isChild: boolean;
}

function CounterSale() {
  const params = useParams<{ tripId: string }>();
  const search = useSearchParams();
  const tripId = params.tripId;
  const boardingStopId = search.get('boardingStopId') ?? '';
  const alightingStopId = search.get('alightingStopId') ?? '';
  const fareParam = Number(search.get('fare') ?? '');

  const auth = useAuth();
  const trip = useTrip(tripId);
  const seats = useTripSeats(tripId);
  const shift = useAgentOpenShift(auth.user?.uid);
  const booking = useCreateCounterBooking();

  const [selected, setSelected] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, PassengerDraft>>({});
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState(auth.user?.phoneNumber ?? '');
  const [contactEmail, setContactEmail] = useState('');
  const [tendered, setTendered] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef(newIdempotencyKey());

  const t = trip.data;
  const fareMinor = useMemo(() => {
    const fromTrip = t?.fares.find(
      (f) => f.fromStopId === boardingStopId && f.toStopId === alightingStopId,
    )?.amountMinor;
    if (fromTrip !== undefined) return fromTrip;
    return Number.isSafeInteger(fareParam) ? fareParam : 0;
  }, [t, boardingStopId, alightingStopId, fareParam]);

  const totalMinor = multiplyMinor(fareMinor, Math.max(1, selected.length));
  const changeMinor = tendered === null ? null : subtractMinor(tendered, totalMinor);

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
      if (prev.includes(seatLabel)) {
        setDrafts((d) => {
          const next = { ...d };
          delete next[seatLabel];
          return next;
        });
        return prev.filter((s) => s !== seatLabel);
      }
      if (prev.length >= MAX_SEATS_PER_BOOKING) return prev;
      setDrafts((d) => ({
        ...d,
        [seatLabel]: d[seatLabel] ?? { fullName: '', phone: '', isChild: false },
      }));
      return [...prev, seatLabel];
    });
  };

  const setDraft = (seatLabel: string, patch: Partial<PassengerDraft>) =>
    setDrafts((d) => ({
      ...d,
      [seatLabel]: { ...(d[seatLabel] ?? { fullName: '', phone: '', isChild: false }), ...patch },
    }));

  const submit = async () => {
    setError(null);
    if (!shift.data) {
      setError('No open shift. Open a shift before taking cash.');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one seat.');
      return;
    }
    const passengers = selected.map((seatLabel) => ({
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
      await booking.mutateAsync({
        tripId,
        boardingStopId,
        alightingStopId,
        passengers,
        contact: contact.data,
        paymentMethod: 'CASH',
        ...(tendered !== null ? { cashTenderedMinor: tendered } : {}),
        idempotencyKey: idempotencyKey.current,
      });
      toast.success('Booking confirmed and tickets issued');
      idempotencyKey.current = newIdempotencyKey();
    } catch (err) {
      setError((err as ApiError).message);
      idempotencyKey.current = newIdempotencyKey();
    }
  };

  const reset = () => {
    setSelected([]);
    setDrafts({});
    setContactName('');
    setContactEmail('');
    setTendered(null);
    setError(null);
    booking.reset();
  };

  if (trip.isLoading) return <SkeletonBlock lines={6} label="Loading trip" />;
  if (trip.error || !t)
    return (
      <Alert tone="danger" title="Trip not available">
        {trip.error?.message ?? 'That trip could not be found.'}
      </Alert>
    );

  if (booking.data) {
    return (
      <>
        <PageHeader
          title="Booking confirmed"
          description="Tickets are issued. Print the receipt for the passenger."
        />
        <BookingReceipt
          operatorName={t.operatorName}
          bookingReference={booking.data.bookingReference}
          status={booking.data.status}
          routeLabel={`${t.routeCode} (${t.stops[0]?.cityName ?? ''} to ${
            t.stops[t.stops.length - 1]?.cityName ?? ''
          })`}
          departureAt={t.departureAt}
          boardingStationName={
            t.stops.find((s) => s.stopId === boardingStopId)?.stationName ?? null
          }
          alightingStationName={
            t.stops.find((s) => s.stopId === alightingStopId)?.stationName ?? null
          }
          passengers={selected.map((seatLabel) => ({
            seatLabel,
            fullName: drafts[seatLabel]?.fullName ?? '',
            isChild: drafts[seatLabel]?.isChild ?? false,
          }))}
          contactName={contactName}
          contactPhone={contactPhone}
          totalMinor={booking.data.totalMinor}
          bookingFeeMinor={booking.data.bookingFeeMinor}
          changeDueMinor={booking.data.changeDueMinor}
          paymentLabel="Cash at counter"
          actions={
            <>
              <Button onClick={() => window.print()}>Print receipt</Button>
              <Button variant="outline" onClick={reset}>
                New sale
              </Button>
              <Button asChild variant="ghost">
                <Link href="/bookings">Look up a booking</Link>
              </Button>
            </>
          }
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`Sell seats - ${t.routeCode}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <LusakaTime value={t.departureAt} />
            <StatusBadge status={t.status} />
            <span className="tabular-nums">{formatZmw(fareMinor)} per seat</span>
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link href="/">Back to search</Link>
          </Button>
        }
      />

      {shift.isLoading ? null : shift.data ? (
        <Alert tone="success" title="Shift open" className="mb-4">
          Cash sales are recorded against your open shift at {shift.data.stationId}. Cash on hand{' '}
          {formatZmw(addMinor(shift.data.openingFloatMinor, shift.data.cashSalesMinor))}.
        </Alert>
      ) : (
        <Alert tone="danger" title="No open shift" className="mb-4">
          <p>Counter sales need an open cashier shift. Open one before taking cash.</p>
          <div className="mt-2">
            <Button asChild size="sm">
              <Link href="/shift">Open a shift</Link>
            </Button>
          </div>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <Card>
          <CardHeader>
            <CardTitle>Seat map</CardTitle>
            <p className="text-sm text-muted-foreground">
              Pick up to {MAX_SEATS_PER_BOOKING} seats. The map updates live.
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
                selected={selected}
                onToggle={toggleSeat}
                maxSelectable={MAX_SEATS_PER_BOOKING}
                label="Seat map for this trip"
                busy={booking.isPending}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Passengers and payment</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            {selected.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Select seats on the map to add passengers.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {selected.map((seatLabel) => {
                  const d = drafts[seatLabel] ?? { fullName: '', phone: '', isChild: false };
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
                              onChange={(ev) => setDraft(seatLabel, { fullName: ev.target.value })}
                            />
                          )}
                        </Field>
                        <Field label="Phone (optional)" hint="E.164, e.g. +260971234567">
                          {(c) => (
                            <Input
                              {...c}
                              value={d.phone}
                              inputMode="tel"
                              onChange={(ev) => setDraft(seatLabel, { phone: ev.target.value })}
                            />
                          )}
                        </Field>
                        <Checkbox
                          label="Child fare"
                          checked={d.isChild}
                          onChange={(ev) => setDraft(seatLabel, { isChild: ev.target.checked })}
                        />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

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
              <Field label="Contact phone" required hint="E.164, e.g. +260971234567">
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
                <span className="tabular-nums">{formatZmw(fareMinor)}</span>
              </div>
              <div className="flex justify-between">
                <span>Seats</span>
                <span className="tabular-nums">{selected.length}</span>
              </div>
              <div className="mt-1 flex justify-between border-t border-border pt-1 text-base font-bold">
                <span>Total due</span>
                <span className="tabular-nums">{formatZmw(totalMinor)}</span>
              </div>
              {changeMinor !== null ? (
                <div className="mt-1 flex justify-between">
                  <span>Change due</span>
                  <span className="tabular-nums">{formatZmw(changeMinor)}</span>
                </div>
              ) : null}
            </div>

            <Field label="Cash tendered" hint="Kwacha. Leave blank for exact payment.">
              {(c) => <MoneyInput {...c} valueMinor={tendered} onChangeMinor={setTendered} />}
            </Field>

            <Button
              onClick={() => void submit()}
              loading={booking.isPending}
              disabled={!shift.data || selected.length === 0}
            >
              Take cash and issue tickets
            </Button>
            {!shift.data ? (
              <p className="text-xs text-red-800">Sales are blocked until a shift is open.</p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function CounterSalePage() {
  return (
    <Suspense fallback={<SkeletonBlock lines={6} label="Loading" />}>
      <CounterSale />
    </Suspense>
  );
}
