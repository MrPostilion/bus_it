'use client';
import { useRef, useState } from 'react';
import { z } from 'zod';
import {
  newIdempotencyKey,
  useAuth,
  useBulkCreateTrips,
  useBuses,
  useEmployees,
  useRoutes,
  type ApiError,
} from '@bus-it/api-client';
import type { CallableOutput } from '@bus-it/shared';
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
  Select,
  toast,
  useZodForm,
} from '@bus-it/ui';
import { dateRange, lusakaToday } from '@/lib/lusaka';

const bulkSchema = z.object({
  routeId: z.string().min(1, 'Choose a route'),
  busId: z.string().optional(),
  driverUid: z.string().optional(),
  conductorUid: z.string().optional(),
  departureLocalTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm'),
  startDate: z.iso.date('Choose the first date'),
  days: z.coerce.number().int().min(1, 'At least one day').max(31, 'At most 31 dates'),
  publish: z.boolean(),
});

export function BulkTripForm() {
  const { operatorId } = useAuth();
  const routes = useRoutes(operatorId);
  const buses = useBuses(operatorId);
  const employees = useEmployees(operatorId);
  const bulk = useBulkCreateTrips();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CallableOutput<'trips-bulkCreateTrips'> | null>(null);
  const idempotencyKey = useRef(newIdempotencyKey());

  const form = useZodForm(bulkSchema, {
    defaultValues: {
      routeId: '',
      busId: '',
      driverUid: '',
      conductorUid: '',
      departureLocalTime: '06:00',
      startDate: lusakaToday(),
      days: 7,
      publish: false,
    },
  });
  const e = form.formState.errors;
  const startDate = form.watch('startDate');
  const days = Number(form.watch('days') ?? 1);
  const preview = (() => {
    try {
      return dateRange(startDate, days);
    } catch {
      return [];
    }
  })();
  const staff = (employees.data ?? []).filter((x) => x.status === 'ACTIVE');

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    setResult(null);
    try {
      const out = await bulk.mutateAsync({
        routeId: v.routeId,
        busId: v.busId ? v.busId : null,
        driverUid: v.driverUid ? v.driverUid : null,
        conductorUid: v.conductorUid ? v.conductorUid : null,
        departureLocalTime: v.departureLocalTime,
        dates: dateRange(v.startDate, v.days),
        publish: v.publish,
        idempotencyKey: idempotencyKey.current,
      });
      setResult(out);
      toast.success(
        `${out.created.length} trip${out.created.length === 1 ? '' : 's'} created` +
          (out.conflicts.length > 0 ? `, ${out.conflicts.length} conflicted` : ''),
      );
      idempotencyKey.current = newIdempotencyKey();
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message);
      for (const [path, msgs] of Object.entries(apiErr.fields)) {
        form.setError(path as never, { message: msgs[0] ?? 'Invalid' });
      }
      idempotencyKey.current = newIdempotencyKey();
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Schedule</CardTitle>
          <p className="text-sm text-muted-foreground">
            One departure per date at the same local time, up to 31 dates.
          </p>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Route" required error={e.routeId?.message} className="sm:col-span-2">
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
          <Field
            label="Departure time"
            required
            hint="Africa/Lusaka (CAT)"
            error={e.departureLocalTime?.message}
          >
            {(c) => <Input {...c} type="time" {...form.register('departureLocalTime')} />}
          </Field>
          <Field label="First date" required error={e.startDate?.message}>
            {(c) => <Input {...c} type="date" {...form.register('startDate')} />}
          </Field>
          <Field label="Number of dates" required error={e.days?.message} hint="1 to 31">
            {(c) => <Input {...c} type="number" min={1} max={31} {...form.register('days')} />}
          </Field>
          <Field label="Bus" error={e.busId?.message}>
            {(c) => (
              <Select {...c} {...form.register('busId')}>
                <option value="">Assign later</option>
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
          <Field label="Driver" error={e.driverUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('driverUid')}>
                <option value="">Assign later</option>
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
          <Field label="Conductor" error={e.conductorUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('conductorUid')}>
                <option value="">Assign later</option>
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
          <div className="flex items-end pb-2">
            <Checkbox label="Publish all (bookable online)" {...form.register('publish')} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dates to create ({preview.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-wrap gap-2 text-sm">
            {preview.map((d) => (
              <li key={d} className="rounded-full border border-border bg-muted px-2.5 py-0.5">
                {d}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <Button type="submit" loading={bulk.isPending}>
          Create {preview.length} trip{preview.length === 1 ? '' : 's'}
        </Button>
      </div>

      {result ? (
        <Card>
          <CardHeader>
            <CardTitle>Result</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-leaf-800">
                Created ({result.created.length})
              </h3>
              {result.created.length === 0 ? (
                <p className="text-sm text-muted-foreground">No trips were created.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {result.created.map((id) => (
                    <li key={id} className="font-mono text-xs">
                      {id}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-red-800">
                Conflicts ({result.conflicts.length})
              </h3>
              {result.conflicts.length === 0 ? (
                <p className="text-sm text-muted-foreground">No conflicts.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {result.conflicts.map((c) => (
                    <li key={c.date}>
                      <span className="font-medium">{c.date}</span> - {c.appCode}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </form>
  );
}
