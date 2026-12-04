'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Permission,
  useBlockSeats,
  useTrip,
  useTripSeats,
  type ApiError,
} from '@bus-it/api-client';
import type { SeatStatus } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  SeatMap,
  SkeletonBlock,
  StatusBadge,
  toast,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

const REASON_MAX = 100;

export default function TripSeatsPage() {
  const params = useParams<{ id: string }>();
  const tripId = params.id;
  const trip = useTrip(tripId);
  const seats = useTripSeats(tripId);
  const block = useBlockSeats();
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      (seats.data ?? []).map((s) => ({
        seatLabel: s.seatLabel,
        row: s.row,
        col: s.col,
        deck: s.deck,
        status: s.status as SeatStatus,
        blockedReason: s.blockedReason,
      })),
    [seats.data],
  );
  const counts = useMemo(() => {
    const out: Record<SeatStatus, number> = { AVAILABLE: 0, HELD: 0, BOOKED: 0, BLOCKED: 0 };
    for (const s of rows) out[s.status] += 1;
    return out;
  }, [rows]);
  const blocked = rows.filter((s) => s.status === 'BLOCKED');

  const toggle = (seatLabel: string) => {
    setSelected((prev) =>
      prev.includes(seatLabel) ? prev.filter((s) => s !== seatLabel) : [...prev, seatLabel],
    );
  };

  const submit = async (blockedFlag: boolean) => {
    setError(null);
    if (selected.length === 0) {
      setError('Select at least one seat.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Give a reason of at least 3 characters.');
      return;
    }
    try {
      await block.mutateAsync({
        tripId,
        seatLabels: selected,
        blocked: blockedFlag,
        reason: reason.trim(),
      });
      toast.success(
        `${selected.length} seat${selected.length === 1 ? '' : 's'} ${blockedFlag ? 'blocked' : 'unblocked'}`,
      );
      setSelected([]);
      setReason('');
    } catch (err) {
      setError((err as ApiError).message);
    }
  };

  return (
    <RequirePermission permission={Permission.SEAT_BLOCK}>
      <PageHeader
        title="Seat blocking"
        description={
          trip.data ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {trip.data.routeCode} - <LusakaTime value={trip.data.departureAt} />
              <StatusBadge status={trip.data.status} />
            </span>
          ) : (
            'Block or release seats on this trip.'
          )
        }
        actions={
          <Button asChild variant="outline">
            <Link href={`/trips/${tripId}`}>Back to trip</Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <CardHeader>
            <CardTitle>Seat map</CardTitle>
            <p className="text-sm text-muted-foreground">
              {counts.AVAILABLE} available, {counts.HELD} on hold, {counts.BOOKED} sold,{' '}
              {counts.BLOCKED} blocked. Updates live as seats are sold.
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
                seats={rows}
                selected={selected}
                onToggle={toggle}
                selectableStatuses={['AVAILABLE', 'BLOCKED']}
                label="Seat map for this trip"
                busy={block.isPending}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Block or release</CardTitle>
            <p className="text-sm text-muted-foreground">
              Select available seats to block, or blocked seats to release.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <p className="text-sm">
              <span className="font-semibold tabular-nums">{selected.length}</span> selected
              {selected.length > 0 ? `: ${selected.join(', ')}` : ''}
            </p>
            <Field
              label="Reason"
              required
              hint={`Recorded in the audit log. ${reason.length}/${REASON_MAX} characters.`}
            >
              {(c) => (
                <Input
                  {...c}
                  value={reason}
                  maxLength={REASON_MAX}
                  onChange={(ev) => setReason(ev.target.value)}
                  placeholder="e.g. Reserved for crew"
                />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void submit(true)}
                loading={block.isPending}
                disabled={selected.length === 0}
              >
                Block seats
              </Button>
              <Button
                variant="outline"
                onClick={() => void submit(false)}
                loading={block.isPending}
                disabled={selected.length === 0}
              >
                Unblock seats
              </Button>
            </div>
            {blocked.length > 0 ? (
              <div>
                <h3 className="mb-1 text-sm font-semibold text-navy-900">Currently blocked</h3>
                <ul className="space-y-1 text-sm">
                  {blocked.map((s) => (
                    <li key={s.seatLabel}>
                      <span className="font-mono font-semibold">{s.seatLabel}</span>
                      {s.blockedReason ? ` - ${s.blockedReason}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </RequirePermission>
  );
}
