'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  useAuth,
  useCreateBus,
  useEmployees,
  useSeatLayouts,
  useUpdateBus,
  type ApiError,
} from '@bus-it/api-client';
import { AMENITY_VALUES, BUS_TYPE_VALUES, createBusInput, type BusDoc } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  Field,
  Input,
  Select,
  humanizeEnum,
  toast,
  useZodForm,
} from '@bus-it/ui';

const yearField = {
  setValueAs: (v: string) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
};

export function BusForm({ existing }: { existing?: BusDoc }) {
  const router = useRouter();
  const { operatorId } = useAuth();
  const layouts = useSeatLayouts(operatorId);
  const employees = useEmployees(operatorId);
  const create = useCreateBus();
  const update = useUpdateBus();
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(createBusInput, {
    defaultValues: existing
      ? {
          registrationNumber: existing.registrationNumber,
          fleetNumber: existing.fleetNumber,
          make: existing.make,
          model: existing.model,
          year: existing.year,
          seatLayoutId: existing.seatLayoutId,
          busType: existing.busType,
          amenities: existing.amenities,
          defaultDriverUid: existing.defaultDriverUid,
          defaultConductorUid: existing.defaultConductorUid,
          photoPath: existing.photoPath,
        }
      : {
          registrationNumber: '',
          fleetNumber: '',
          make: '',
          model: '',
          seatLayoutId: '',
          busType: 'STANDARD',
          amenities: [],
        },
  });
  const e = form.formState.errors;
  const staff = (employees.data ?? []).filter((x) => x.status === 'ACTIVE');
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      if (existing) await update.mutateAsync({ ...v, busId: existing.id });
      else await create.mutateAsync(v);
      toast.success(existing ? 'Bus updated' : 'Bus added');
      router.push('/fleet');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message);
      for (const [path, msgs] of Object.entries(apiErr.fields))
        form.setError(path as never, { message: msgs[0] ?? 'Invalid' });
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Registration number"
            required
            hint="e.g. ABC 1234"
            error={e.registrationNumber?.message}
          >
            {(c) => <Input {...c} {...form.register('registrationNumber')} />}
          </Field>
          <Field label="Fleet number" required error={e.fleetNumber?.message}>
            {(c) => <Input {...c} {...form.register('fleetNumber')} />}
          </Field>
          <Field label="Make" required error={e.make?.message}>
            {(c) => <Input {...c} {...form.register('make')} />}
          </Field>
          <Field label="Model" required error={e.model?.message}>
            {(c) => <Input {...c} {...form.register('model')} />}
          </Field>
          <Field label="Year" error={e.year?.message}>
            {(c) => <Input {...c} type="number" {...form.register('year', yearField)} />}
          </Field>
          <Field label="Bus type" required error={e.busType?.message}>
            {(c) => (
              <Select {...c} {...form.register('busType')}>
                {BUS_TYPE_VALUES.map((t) => (
                  <option key={t} value={t}>
                    {humanizeEnum(t)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Seat layout"
            required
            hint="Capacity comes from the layout."
            error={e.seatLayoutId?.message}
            className="sm:col-span-2"
          >
            {(c) => (
              <Select {...c} {...form.register('seatLayoutId')}>
                <option value="">Select layout</option>
                {(layouts.data ?? [])
                  .filter((l) => l.status === 'ACTIVE')
                  .map((l) => (
                    <option
                      key={l.id}
                      value={l.id}
                    >{`${l.name} (v${l.version}, ${l.seatCount} seats)`}</option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="Default driver" error={e.defaultDriverUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('defaultDriverUid')}>
                <option value="">None</option>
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
          <Field label="Default conductor" error={e.defaultConductorUid?.message}>
            {(c) => (
              <Select {...c} {...form.register('defaultConductorUid')}>
                <option value="">None</option>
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
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-sm font-medium">Amenities</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {AMENITY_VALUES.map((a) => (
                <Checkbox
                  key={a}
                  label={humanizeEnum(a)}
                  value={a}
                  {...form.register('amenities')}
                />
              ))}
            </div>
          </fieldset>
        </CardContent>
      </Card>
      <div className="flex gap-2">
        <Button type="submit" loading={create.isPending || update.isPending}>
          {existing ? 'Save bus' : 'Add bus'}
        </Button>
        <Button variant="outline" onClick={() => router.push('/fleet')}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
