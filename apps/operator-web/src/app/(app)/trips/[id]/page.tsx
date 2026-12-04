'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { z } from 'zod';
import {
  Permission,
  useAssignTripResources,
  useAuth,
  useBuses,
  useCancelTrip,
  useEmployees,
  usePublishTrip,
  useTrip,
  useUpdateTrip,
  type ApiError,
} from '@bus-it/api-client';
import { formatZmw } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  Select,
  SkeletonBlock,
  StatusBadge,
  toast,
  toDate,
  useZodForm,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';
import { combineLusakaDateTime, lusakaDateInput, lusakaTimeInput } from '@/lib/lusaka';

const editSchema = z.object({
  departureDate: z.iso.date('Choose the departure date'),
  departureTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm'),
  bookingOpensDate: z.string().optional(),
  bookingOpensTime: z.string().optional(),
  bookingClosesDate: z.string().optional(),
  bookingClosesTime: z.string().optional(),
  delayMinutes: z.coerce.number().int().min(0).max(1440).optional(),
});

const assignSchema = z.object({
  busId: z.string().optional(),
  driverUid: z.string().optional(),
  conductorUid: z.string().optional(),
});

export default function TripDetailPage() {
  const params = useParams<{ id: string }>();
  const tripId = params.id;
  const { operatorId } = useAuth();
  const trip = useTrip(tripId);
  const buses = useBuses(operatorId);
  const employees = useEmployees(operatorId);
  const update = useUpdateTrip();
  const assign = useAssignTripResources();
  const publish = usePublishTrip();
  const cancel = useCancelTrip();
  const [error, setError] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const editForm = useZodForm(editSchema, {
    defaultValues: {
      departureDate: '',
      departureTime: '06:00',
      bookingOpensDate: '',
      bookingOpensTime: '',
      bookingClosesDate: '',
      bookingClosesTime: '',
      delayMinutes: 0,
    },
  });
  const assignForm = useZodForm(assignSchema, {
    defaultValues: { busId: '', driverUid: '', conductorUid: '' },
  });

  const t = trip.data;
  useEffect(() => {
    if (!t) return;
    const dep = toDate(t.departureAt);
    const opens = toDate(t.bookingOpensAt);
    const closes = toDate(t.bookingClosesAt);
    editForm.reset({
      departureDate: dep ? lusakaDateInput(dep) : '',
      departureTime: dep ? lusakaTimeInput(dep) : '06:00',
      bookingOpensDate: opens ? lusakaDateInput(opens) : '',
      bookingOpensTime: opens ? lusakaTimeInput(opens) : '',
      bookingClosesDate: closes ? lusakaDateInput(closes) : '',
      bookingClosesTime: closes ? lusakaTimeInput(closes) : '',
      delayMinutes: t.delayMinutes,
    });
    assignForm.reset({
      busId: t.busId ?? '',
      driverUid: t.driverUid ?? '',
      conductorUid: t.conductorUid ?? '',
    });
    // Forms are seeded once per loaded trip.
  }, [t?.id, t?.departureAt, t?.bookingOpensAt, t?.bookingClosesAt, t?.delayMinutes]);

  const staff = (employees.data ?? []).filter((x) => x.status === 'ACTIVE');
  const e = editForm.formState.errors;
  const ae = assignForm.formState.errors;

  const saveEdit = editForm.handleSubmit(async (v) => {
    setError(null);
    try {
      await update.mutateAsync({
        tripId,
        departureAt: combineLusakaDateTime(v.departureDate, v.departureTime),
        ...(v.bookingOpensDate && v.bookingOpensTime
          ? { bookingOpensAt: combineLusakaDateTime(v.bookingOpensDate, v.bookingOpensTime) }
          : {}),
        ...(v.bookingClosesDate && v.bookingClosesTime
          ? { bookingClosesAt: combineLusakaDateTime(v.bookingClosesDate, v.bookingClosesTime) }
          : {}),
        ...(v.delayMinutes !== undefined ? { delayMinutes: v.delayMinutes } : {}),
      });
      toast.success('Trip updated');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message);
      for (const [path, msgs] of Object.entries(apiErr.fields)) {
        editForm.setError(path as never, { message: msgs[0] ?? 'Invalid' });
      }
    }
  });

  const saveAssign = assignForm.handleSubmit(async (v) => {
    setAssignError(null);
    try {
      await assign.mutateAsync({
        tripId,
        busId: v.busId ? v.busId : null,
        driverUid: v.driverUid ? v.driverUid : null,
        conductorUid: v.conductorUid ? v.conductorUid : null,
      });
      toast.success('Resources assigned');
    } catch (err) {
      setAssignError((err as ApiError).message);
    }
  });

  if (trip.isLoading) {
    return (
      <RequirePermission permission={Permission.TRIP_READ}>
        <PageHeader title="Trip" />
        <SkeletonBlock lines={6} label="Loading trip" />
      </RequirePermission>
    );
  }

  if (trip.error || !t) {
    return (
      <RequirePermission permission={Permission.TRIP_READ}>
        <PageHeader title="Trip" />
        <Alert tone="danger" title="Trip not available">
          {trip.error?.message ?? 'That trip could not be found.'}
        </Alert>
      </RequirePermission>
    );
  }

  return (
    <RequirePermission permission={Permission.TRIP_READ}>
      <PageHeader
        title={`Trip ${t.routeCode}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <LusakaTime value={t.departureAt} />
            <StatusBadge status={t.status} />
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/trips/${t.id}/seats`}>Seat blocking</Link>
            </Button>
            {t.status === 'DRAFT' ? (
              <Button onClick={() => setPublishOpen(true)}>Publish</Button>
            ) : null}
            {t.status !== 'CANCELLED' && t.status !== 'COMPLETED' ? (
              <Button variant="danger" onClick={() => setCancelOpen(true)}>
                Cancel trip
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Service date</dt>
                <dd className="font-medium">{t.serviceDate}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Arrival (est.)</dt>
                <dd className="font-medium">
                  <LusakaTime value={t.arrivalEta} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Bus</dt>
                <dd className="font-medium">{t.busRegistration ?? 'Unassigned'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Seats</dt>
                <dd className="font-medium tabular-nums">
                  {t.seatsAvailable} available of {t.seatCapacity}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Booking opens</dt>
                <dd className="font-medium">
                  <LusakaTime value={t.bookingOpensAt} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Booking closes</dt>
                <dd className="font-medium">
                  <LusakaTime value={t.bookingClosesAt} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Delay</dt>
                <dd className="font-medium tabular-nums">{t.delayMinutes} min</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Lowest fare</dt>
                <dd className="font-medium tabular-nums">
                  {t.fares.length > 0
                    ? formatZmw(Math.min(...t.fares.map((f) => f.amountMinor)))
                    : '-'}
                </dd>
              </div>
            </dl>
            {t.cancelReason ? (
              <Alert tone="warning" title="Cancellation reason" className="mt-4">
                {t.cancelReason}
              </Alert>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Assign resources</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveAssign} noValidate className="flex flex-col gap-3">
              {assignError ? <Alert tone="danger">{assignError}</Alert> : null}
              <Field label="Bus" error={ae.busId?.message}>
                {(c) => (
                  <Select {...c} {...assignForm.register('busId')}>
                    <option value="">Unassigned</option>
                    {(buses.data ?? [])
                      .filter((b) => b.status === 'ACTIVE')
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.fleetNumber} - {b.registrationNumber}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label="Driver" error={ae.driverUid?.message}>
                {(c) => (
                  <Select {...c} {...assignForm.register('driverUid')}>
                    <option value="">Unassigned</option>
                    {staff
                      .filter((x) => x.role === 'DRIVER')
                      .map((x) => (
                        <option key={x.uid} value={x.uid}>
                          {x.displayName}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label="Conductor" error={ae.conductorUid?.message}>
                {(c) => (
                  <Select {...c} {...assignForm.register('conductorUid')}>
                    <option value="">Unassigned</option>
                    {staff
                      .filter((x) => x.role === 'CONDUCTOR')
                      .map((x) => (
                        <option key={x.uid} value={x.uid}>
                          {x.displayName}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Button type="submit" loading={assign.isPending} className="self-start">
                Save assignment
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Edit schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveEdit} noValidate className="grid gap-3 sm:grid-cols-2">
            {error ? (
              <div className="sm:col-span-2">
                <Alert tone="danger">{error}</Alert>
              </div>
            ) : null}
            <Field label="Departure date" required error={e.departureDate?.message}>
              {(c) => <Input {...c} type="date" {...editForm.register('departureDate')} />}
            </Field>
            <Field label="Departure time" required error={e.departureTime?.message}>
              {(c) => <Input {...c} type="time" {...editForm.register('departureTime')} />}
            </Field>
            <Field label="Booking opens (date)" error={e.bookingOpensDate?.message}>
              {(c) => <Input {...c} type="date" {...editForm.register('bookingOpensDate')} />}
            </Field>
            <Field label="Booking opens (time)" error={e.bookingOpensTime?.message}>
              {(c) => <Input {...c} type="time" {...editForm.register('bookingOpensTime')} />}
            </Field>
            <Field label="Booking closes (date)" error={e.bookingClosesDate?.message}>
              {(c) => <Input {...c} type="date" {...editForm.register('bookingClosesDate')} />}
            </Field>
            <Field label="Booking closes (time)" error={e.bookingClosesTime?.message}>
              {(c) => <Input {...c} type="time" {...editForm.register('bookingClosesTime')} />}
            </Field>
            <Field
              label="Delay (minutes)"
              hint="0 to 1440. Shown to customers on the trip."
              error={e.delayMinutes?.message}
            >
              {(c) => (
                <Input
                  {...c}
                  type="number"
                  min={0}
                  max={1440}
                  {...editForm.register('delayMinutes')}
                />
              )}
            </Field>
            <div className="flex items-end">
              <Button type="submit" loading={update.isPending}>
                Save changes
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={publishOpen}
        onOpenChange={(o) => {
          setPublishOpen(o);
          if (!o) setDialogError(null);
        }}
        title="Publish this trip?"
        description="Publishing makes the trip bookable online and visible in search."
        confirmLabel="Publish"
        loading={publish.isPending}
        error={dialogError}
        onConfirm={async () => {
          try {
            await publish.mutateAsync({ tripId });
            toast.success('Trip published');
            setPublishOpen(false);
          } catch (err) {
            setDialogError((err as ApiError).message);
          }
        }}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          setCancelOpen(o);
          if (!o) setDialogError(null);
        }}
        title="Cancel this trip?"
        description="Seats are released and the reason is recorded in the audit log."
        reasonLabel="Reason for cancelling"
        tone="danger"
        confirmLabel="Cancel trip"
        loading={cancel.isPending}
        error={dialogError}
        onConfirm={async (reason) => {
          try {
            await cancel.mutateAsync({ tripId, reason });
            toast.success('Trip cancelled');
            setCancelOpen(false);
          } catch (err) {
            setDialogError((err as ApiError).message);
          }
        }}
      />
    </RequirePermission>
  );
}
