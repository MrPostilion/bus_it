'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  useAuth,
  useCreateRoute,
  useStations,
  useUpdateRoute,
  type ApiError,
} from '@bus-it/api-client';
import { formatZmw, toMinor, type RouteDoc } from '@bus-it/shared';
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
  toast,
} from '@bus-it/ui';
import { StationPicker } from '@/components/station-picker';
import {
  buildRoute,
  emptyRoute,
  emptyStop,
  farePairs,
  fareKey,
  routeToValues,
  routeTotals,
  type RouteValues,
  type StopRow,
} from '@/lib/route-form';

function previewKwacha(raw: string): string {
  if (raw.trim() === '') return '';
  try {
    return formatZmw(toMinor(raw));
  } catch {
    return 'Invalid amount';
  }
}

export function RouteForm({ existing }: { existing?: RouteDoc }) {
  const router = useRouter();
  const { operatorId } = useAuth();
  const stations = useStations({ operatorId });
  const create = useCreateRoute();
  const update = useUpdateRoute();
  const [values, setValues] = useState<RouteValues>(() =>
    existing ? routeToValues(existing) : emptyRoute(),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const stationName = useMemo(
    () => new Map((stations.data ?? []).map((s) => [s.id, s.name])),
    [stations.data],
  );
  const totals = routeTotals(values);
  const pairs = farePairs(values.stops);
  const lastIdx = values.stops.length - 1;

  const patchStop = (i: number, patch: Partial<StopRow>) =>
    setValues((v) => ({ ...v, stops: v.stops.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const addStop = () =>
    setValues((v) => {
      const stops = [...v.stops];
      stops.splice(stops.length - 1, 0, emptyStop(stops));
      return { ...v, stops };
    });
  const removeStop = (i: number) =>
    setValues((v) => {
      const removed = v.stops[i];
      const stops = v.stops.filter((_, j) => j !== i);
      const fares = Object.fromEntries(
        Object.entries(v.fares).filter(([k]) => !removed || !k.split('>').includes(removed.stopId)),
      );
      return { ...v, stops, fares };
    });
  const moveStop = (i: number, dir: -1 | 1) =>
    setValues((v) => {
      const j = i + dir;
      if (j < 1 || j > v.stops.length - 2 || i < 1 || i > v.stops.length - 2) return v;
      const stops = [...v.stops];
      [stops[i], stops[j]] = [stops[j]!, stops[i]!];
      return { ...v, stops };
    });

  const save = async () => {
    setServerError(null);
    const built = buildRoute(values);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors([]);
    try {
      if (existing) await update.mutateAsync({ routeId: existing.id, route: built.route });
      else await create.mutateAsync({ route: built.route });
      toast.success(existing ? 'Route updated' : 'Route created');
      router.push('/routes');
    } catch (e) {
      const err = e as ApiError;
      setServerError(err.message);
      const fieldMsgs = Object.entries(err.fields).flatMap(([p, m]) => m.map((x) => `${p}: ${x}`));
      if (fieldMsgs.length) setErrors(fieldMsgs);
    }
  };

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {serverError ? <Alert tone="danger">{serverError}</Alert> : null}
      {errors.length > 0 ? (
        <Alert tone="warning" title="Please fix the following">
          <ul className="list-disc pl-4">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {existing ? (
        <Alert tone="info">
          Existing trips keep their original stops and fares; changes apply to trips created
          afterwards.
        </Alert>
      ) : null}
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Route code"
            required
            hint="2-16 letters, digits, dashes. Unique per operator."
          >
            {(c) => (
              <Input
                {...c}
                value={values.code}
                onChange={(e) => setValues({ ...values, code: e.target.value })}
              />
            )}
          </Field>
          <Field label="Route name" required>
            {(c) => (
              <Input
                {...c}
                value={values.name}
                onChange={(e) => setValues({ ...values, name: e.target.value })}
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Stops</CardTitle>
          <p className="text-sm text-muted-foreground">
            First stop is the origin, last is the destination. Times are minutes after the trip
            departs; distances in km from the origin.
            {totals.durationMinutes !== null && totals.distanceKm !== null
              ? ` Total: ${Math.floor(totals.durationMinutes / 60)} h ${totals.durationMinutes % 60} min, ${totals.distanceKm} km.`
              : ''}
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {values.stops.map((s, i) => {
            const role =
              i === 0 ? 'Origin' : i === lastIdx ? 'Destination' : `Intermediate stop ${i}`;
            return (
              <fieldset key={s.stopId} className="rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-semibold text-navy-900">
                  {role} <span className="font-normal text-muted-foreground">({s.stopId})</span>
                </legend>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label="Station" required className="sm:col-span-2">
                    {(c) => (
                      <StationPicker
                        id={c.id}
                        label={`${role} station`}
                        value={s.stationId}
                        onChange={(stationId) => patchStop(i, { stationId })}
                      />
                    )}
                  </Field>
                  <Field label="Arrives (min)" required>
                    {(c) => (
                      <Input
                        {...c}
                        type="number"
                        min={0}
                        disabled={i === 0}
                        value={i === 0 ? '0' : s.arrival}
                        onChange={(e) => patchStop(i, { arrival: e.target.value })}
                      />
                    )}
                  </Field>
                  {i !== lastIdx ? (
                    <Field label="Departs (min)" required>
                      {(c) => (
                        <Input
                          {...c}
                          type="number"
                          min={0}
                          value={s.departure}
                          onChange={(e) => patchStop(i, { departure: e.target.value })}
                        />
                      )}
                    </Field>
                  ) : (
                    <span />
                  )}
                  <Field label="Distance from origin (km)" required>
                    {(c) => (
                      <Input
                        {...c}
                        type="number"
                        min={0}
                        step="any"
                        disabled={i === 0}
                        value={i === 0 ? '0' : s.distanceKm}
                        onChange={(e) => patchStop(i, { distanceKm: e.target.value })}
                      />
                    )}
                  </Field>
                  {i > 0 && i < lastIdx ? (
                    <div className="flex items-end gap-4 sm:col-span-2">
                      <Checkbox
                        label="Boarding allowed"
                        checked={s.allowBoarding}
                        onChange={(e) => patchStop(i, { allowBoarding: e.target.checked })}
                      />
                      <Checkbox
                        label="Alighting allowed"
                        checked={s.allowAlighting}
                        onChange={(e) => patchStop(i, { allowAlighting: e.target.checked })}
                      />
                    </div>
                  ) : null}
                  {i > 0 && i < lastIdx ? (
                    <div className="flex items-end gap-2 sm:col-span-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => moveStop(i, -1)}
                        disabled={i === 1}
                      >
                        Up<span className="sr-only"> {role}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => moveStop(i, 1)}
                        disabled={i === lastIdx - 1}
                      >
                        Down<span className="sr-only"> {role}</span>
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => removeStop(i)}>
                        Remove<span className="sr-only"> {role}</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              </fieldset>
            );
          })}
          <div>
            <Button variant="outline" onClick={addStop} disabled={values.stops.length >= 30}>
              Add intermediate stop
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Fares (Kwacha)</CardTitle>
          <p className="text-sm text-muted-foreground">
            Enter fares in Kwacha (for example 250 or 250.50); they are stored in ngwee. The origin
            to destination fare is required. Leave other pairs blank if not sold.
          </p>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {pairs.map(({ from, to }) => {
            const key = fareKey(from.stopId, to.stopId);
            const raw = values.fares[key] ?? '';
            return (
              <Field
                key={key}
                label={`${stationName.get(from.stationId) ?? from.stopId} to ${stationName.get(to.stationId) ?? to.stopId}`}
                hint={previewKwacha(raw)}
              >
                {(c) => (
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="text-sm font-medium">
                      K
                    </span>
                    <Input
                      {...c}
                      inputMode="decimal"
                      value={raw}
                      onChange={(e) =>
                        setValues({ ...values, fares: { ...values.fares, [key]: e.target.value } })
                      }
                    />
                  </div>
                )}
              </Field>
            );
          })}
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <Button onClick={() => void save()} loading={create.isPending || update.isPending}>
          {existing ? 'Save route' : 'Create route'}
        </Button>
        <Button variant="outline" onClick={() => router.push('/routes')}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
