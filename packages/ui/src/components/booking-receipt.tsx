import * as React from 'react';
import { BRAND, formatZmw, subtractMinor } from '@bus-it/shared';
import { cn } from '../lib/cn';
import { StatusBadge } from './status-badge';
import { formatInstant, type InstantLike } from './time';
import { Logo } from './logo';

export interface ReceiptPassenger {
  seatLabel: string;
  fullName: string;
  isChild: boolean;
}

export interface BookingReceiptProps {
  appName?: string;
  operatorName: string;
  bookingReference: string;
  status: string;
  routeLabel: string;
  departureAt: InstantLike;
  boardingStationName?: string | null;
  alightingStationName?: string | null;
  passengers: readonly ReceiptPassenger[];
  contactName: string;
  contactPhone: string;
  totalMinor: number;
  bookingFeeMinor: number;
  paymentLabel?: string | null;
  changeDueMinor?: number | null;
  issuedAt?: InstantLike;
  /** Buttons (print, new sale) rendered outside the printed area. */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Printable booking receipt. Uses the brand logo and palette, prints on white with the logo on
 * its black tile, and keeps the money in integer ngwee rendered as Kwacha.
 */
export function BookingReceipt({
  appName = BRAND.name,
  operatorName,
  bookingReference,
  status,
  routeLabel,
  departureAt,
  boardingStationName,
  alightingStationName,
  passengers,
  contactName,
  contactPhone,
  totalMinor,
  bookingFeeMinor,
  paymentLabel,
  changeDueMinor,
  issuedAt,
  actions,
  className,
}: BookingReceiptProps) {
  const fareMinor = subtractMinor(totalMinor, bookingFeeMinor);
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {actions ? <div className="flex flex-wrap gap-2 print:hidden">{actions}</div> : null}
      <article
        aria-label={`Booking receipt ${bookingReference}`}
        className="mx-auto w-full max-w-2xl rounded-lg border border-border bg-white p-6 text-navy-900 shadow-sm print:max-w-none print:border-0 print:p-0 print:shadow-none"
      >
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <Logo appName={appName} height={44} />
            <div>
              <p className="text-lg font-bold text-navy-900">{operatorName}</p>
              <p className="text-xs text-muted-foreground">{appName} booking receipt</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Reference</p>
            <p className="font-mono text-xl font-bold tracking-wider text-navy-900">
              {bookingReference}
            </p>
            <StatusBadge status={status} className="mt-1" />
          </div>
        </header>

        <section className="grid gap-3 py-4 sm:grid-cols-2">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Journey</p>
            <p className="font-semibold">{routeLabel}</p>
            <p className="text-sm">{formatInstant(departureAt)}</p>
            {boardingStationName || alightingStationName ? (
              <p className="text-sm text-muted-foreground">
                {boardingStationName ?? '-'} to {alightingStationName ?? '-'}
              </p>
            ) : null}
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Contact</p>
            <p className="font-semibold">{contactName}</p>
            <p className="text-sm tabular-nums">{contactPhone}</p>
            {paymentLabel ? <p className="text-sm text-muted-foreground">{paymentLabel}</p> : null}
          </div>
        </section>

        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Passengers on this booking</caption>
          <thead>
            <tr className="border-y border-border bg-muted text-left">
              <th scope="col" className="px-2 py-1.5 font-semibold">
                Seat
              </th>
              <th scope="col" className="px-2 py-1.5 font-semibold">
                Passenger
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Type
              </th>
            </tr>
          </thead>
          <tbody>
            {passengers.map((p) => (
              <tr key={p.seatLabel} className="border-b border-border">
                <td className="px-2 py-1.5 font-mono font-semibold">{p.seatLabel}</td>
                <td className="px-2 py-1.5">{p.fullName}</td>
                <td className="px-2 py-1.5 text-right">{p.isChild ? 'Child' : 'Adult'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-4 ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Fare</dt>
            <dd className="tabular-nums">{formatZmw(fareMinor)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Booking fee</dt>
            <dd className="tabular-nums">{formatZmw(bookingFeeMinor)}</dd>
          </div>
          <div className="flex justify-between border-t border-border pt-1 text-base font-bold">
            <dt>Total paid</dt>
            <dd className="tabular-nums">{formatZmw(totalMinor)}</dd>
          </div>
          {changeDueMinor !== null && changeDueMinor !== undefined ? (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Change due</dt>
              <dd className="tabular-nums">{formatZmw(changeDueMinor)}</dd>
            </div>
          ) : null}
        </dl>

        <footer className="mt-6 flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span>Issued {issuedAt ? formatInstant(issuedAt) : formatInstant(new Date())}</span>
          <span>Keep this receipt. Present it when boarding.</span>
        </footer>
      </article>
    </div>
  );
}
