'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import {
  newIdempotencyKey,
  useAuth,
  useBuses,
  useCreateTrip,
  useEmployees,
  useRoutes,
  type ApiError,
} from '@bus-it/api-client';
import { formatZmw, type RouteDoc } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  Input,
  MoneyInput,
  Select,
  toast,
  useZodForm,
} from '@bus-it/ui';
import { combineLusakaDateTime, lusakaToday } from '@/lib/lusaka';

const tripFormSchema = z.object({
  routeId: z.string().min(1, 'Choose a route'),
  busId: z.string().optional(),
  driverUid: z.string().optional(),
  conductorUid: z.string().optional(),
  departureDate: z.iso.date('Choose the departure date'),
  departureTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm'),
  publish: z.boolean(),
});

type TripFormValues = z.input<typeof tripFormSchema>;

const fareKey = (fromStopId: string, toStopId: string) => `${fromStopId}__${toStopId}`;

function stopName(route: RouteDoc | undefined, stopId: string): string {
  return route?.stops.find((s) => s.stopId === stopId)?.stationId ?? stopId;
}

export function TripForm() {
  const router = useRouter();
  const { operatorId } = useAuth();
  const routes = useRoutes(operatorId);
  const buses = useBuses(operatorId);
  const employees = useEmployees(operatorId);
  const create = useCreateTrip();
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, number | null>>({});
  const idempotencyKey = useRef(newIdempotencyKey());

  const form = useZodForm(tripFormSchema, {
    defaultValues: {
      routeId: '',
      busId: '',
      driverUid: '',
      conductorUid: '',
      departureDate: lusakaToday(),
      departureTime: '06:00',
      publish: false,
    } satisfies TripFormValues,
  });
  const e = form.formState.errors;
  const selectedRouteId = form.watch('routeId');
  const selectedRoute = useMemo(
    () => (routes.data ?? []).find((r) => r.id === selectedRouteId),
    [routes.data, selectedRouteId],
  );

  // Seed the fare override inputs from the route's configured fares whenever the route changes.
  useEffect(() => {
    const next: Record<string, number | null> = {};
    for (const f of selectedRoute?.fares ?? []) next[fareKey(f.fromStopId, f.toStopId)] = null;
    setOverrides(next);
  }, [selectedRoute]);

  const staff = (employees.data ?? []).filter((x) => x.status === 'ACTIVE');
  const drivers = staff.filter((x) => x.role === 'DRIVER');
  const conductors = staff.filter((x) => x.role === 'CONDUCTOR');

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    const fareOverrides = (selectedRoute?.fares ?? [])
      .map((f) => ({
        fromStopId: f.fromStopId,
        toStopId: f.toStopId,
        amountMinor: overrides[fareKey(f.fromStopId, f.toStopId)] ?? f.amountMinor,
      }))
      .filter((f) => {
        const original = selectedRoute?.fares.find(
          (x) => x.fromStopId === f.fromStopId && x.toStopId === f.toStopId,
        );
        return original ? original.amountMinor !== f.amountMinor : false;
      });
    try {
      await create.mutateAsync({
        routeId: v.routeId,
        busId: v.busId ? v.busId : null,
        driverUid: v.driverUid ? v.driverUid : null,
        conductorUid: v.conductorUid ? v.conductorUid : null,
        departureAt: combineLusakaDateTime(v.departureDate, v.departureTime),
        publish: v.publish,
        idempotencyKey: idempotencyKey.current,
        ...(fareOverrides.length > 0 ? { fareOverrides } : {}),
      });
      toast.success('Trip created');
      router.push('/trips');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message);
      for (const [path, msgs] of Object.entries(apiErr.fields)) {
        form.setError(path as never, { message: msgs[0] ?? 'Invalid' });
      }
      // A rejected key must not be reused for a different payload.
      idempotencyKey.current = newIdempotencyKey();
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Departure</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Route"
            required
            error={e.routeId?.message}
            hint="Only active routes can be scheduled."
            className="sm:col-span-2"
          >
            {(c) => (
              <Select {...c} {...form.register('routeId')}>
                <option value="">Select route</option>
                {(routes.data ?? [])
                  .filter((r) => r.status === 'ACTIVE')
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} - {r.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="Departure date" required error={e.departureDate?.message}>
            {(c) => <Input {...c} type="date" {...form.register('departureDate')} />}
          </Field>
          <Field
            label="Departure time"
            required
            hint="Africa/Lusaka (CAT, UTC+02:00)"
            error={e.departureTime?.message}
          >
            {(c) => <Input {...c} type="time" {...form.register('departureTime')} />}
          </Field>
          <Field label="Bus" error={e.busId?.message}>
            {(c) => (
              <Select {...c} {...form.register('busId')}>
                <option value="">Assign later</option>
                {(buses.data ?? [])
                  .filter((b) => b.status === 'ACTIVE')
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.fleetNumber} - {b.registrationNumber} ({b.seatingCapacity} seats)
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <div className="flex items-end pb-2">
            <Checkbox label="Publish now (bookable online)" {...form.register('publish')} />
          </div>
          <Field label="Driver" error={e.driverUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('driverUid')}>
                <option value="">Assign later</option>
                {drivers.map((x) => (
                  <option key={x.uid} value={x.uid}>
                    {x.displayName}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Conductor" error={e.conductorUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('conductorUid')}>
                <option value="">Assign later</option>
                {conductors.map((x) => (
                  <option key={x.uid} value={x.uid}>
                    {x.displayName}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </CardContent>
      </Card>

      {selectedRoute && selectedRoute.fares.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Fare overrides</CardTitle>
            <p className="text-sm text-muted-foreground">
              Leave blank to use the route fare. Overrides apply to this trip only.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {selectedRoute.fares.map((f) => {
              const key = fareKey(f.fromStopId, f.toStopId);
              return (
                <div key={key} className="grid items-end gap-2 sm:grid-cols-[1fr_12rem]">
                  <div className="text-sm">
                    <p className="font-medium">
                      {stopName(selectedRoute, f.fromStopId)} to{' '}
                      {stopName(selectedRoute, f.toStopId)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Route fare {formatZmw(f.amountMinor)}
                    </p>
                  </div>
                  <Field label="Override (Kwacha)">
                    {(c) => (
                      <MoneyInput
                        {...c}
                        valueMinor={overrides[key] ?? null}
                        onChangeMinor={(minor) =>
                          setOverrides((prev) => ({ ...prev, [key]: minor }))
                        }
                        placeholder={formatZmw(f.amountMinor).replace('K', '')}
                      />
                    )}
                  </Field>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex gap-2">
        <Button type="submit" loading={create.isPending}>
          Create trip
        </Button>
        <Button variant="outline" onClick={() => router.push('/trips')}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
