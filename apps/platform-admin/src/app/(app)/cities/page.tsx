'use client';
import { useState } from 'react';
import { Permission, useAuth, useCities, useUpsertCity, type ApiError } from '@bus-it/api-client';
import { RECORD_STATUS_VALUES, upsertCityInput, type CityDoc } from '@bus-it/shared';
import {
  Alert,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  DialogContent,
  Field,
  Input,
  PageHeader,
  Select,
  StatusBadge,
  humanizeEnum,
  toast,
  useZodForm,
  type Column,
} from '@bus-it/ui';

function CityDialog({
  city,
  open,
  onClose,
}: {
  city: CityDoc | null;
  open: boolean;
  onClose: () => void;
}) {
  const upsert = useUpsertCity();
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(upsertCityInput, {
    values: city
      ? {
          id: city.id,
          name: city.name,
          province: city.province,
          countryCode: city.countryCode,
          location: { lat: city.location.latitude, lng: city.location.longitude },
          isPopular: city.isPopular,
          status: city.status,
        }
      : {
          id: '',
          name: '',
          province: '',
          countryCode: 'ZM',
          location: { lat: undefined as unknown as number, lng: undefined as unknown as number },
          isPopular: false,
          status: 'ACTIVE',
        },
  });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await upsert.mutateAsync(v);
      toast.success(city ? 'City updated' : 'City added');
      onClose();
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent title={city ? `Edit ${city.name}` : 'Add city'}>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <Alert tone="danger" className="sm:col-span-2">
              {error}
            </Alert>
          ) : null}
          <Field
            label="Id (slug)"
            required
            hint="e.g. kapiri-mposhi. Cannot change later."
            error={e.id?.message}
          >
            {(c) => <Input {...c} readOnly={!!city} {...form.register('id')} />}
          </Field>
          <Field label="Name" required error={e.name?.message}>
            {(c) => <Input {...c} {...form.register('name')} />}
          </Field>
          <Field label="Province" required error={e.province?.message}>
            {(c) => <Input {...c} {...form.register('province')} />}
          </Field>
          <Field label="Country code" error={e.countryCode?.message}>
            {(c) => <Input {...c} maxLength={2} {...form.register('countryCode')} />}
          </Field>
          <Field label="Latitude" required error={e.location?.lat?.message}>
            {(c) => (
              <Input
                {...c}
                type="number"
                step="any"
                {...form.register('location.lat', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Longitude" required error={e.location?.lng?.message}>
            {(c) => (
              <Input
                {...c}
                type="number"
                step="any"
                {...form.register('location.lng', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Status" error={e.status?.message}>
            {(c) => (
              <Select {...c} {...form.register('status')}>
                {RECORD_STATUS_VALUES.map((s) => (
                  <option key={s} value={s}>
                    {humanizeEnum(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex items-end">
            <Checkbox label="Popular city" {...form.register('isPopular')} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={upsert.isPending}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CitiesPage() {
  const auth = useAuth();
  const canManage = auth.has(Permission.CITY_MANAGE);
  const q = useCities();
  const [editing, setEditing] = useState<CityDoc | null>(null);
  const [open, setOpen] = useState(false);

  const columns: Column<CityDoc>[] = [
    { id: 'name', header: 'City', sortValue: (c) => c.name.toLowerCase(), cell: (c) => c.name },
    { id: 'id', header: 'Id', cell: (c) => c.id },
    { id: 'province', header: 'Province', sortValue: (c) => c.province, cell: (c) => c.province },
    { id: 'popular', header: 'Popular', cell: (c) => (c.isPopular ? 'Yes' : 'No') },
    { id: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (c: CityDoc) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditing(c);
                  setOpen(true);
                }}
              >
                Edit<span className="sr-only"> {c.name}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Cities"
        description="Cities used by routes and trip search."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              Add city
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Cities"
        columns={columns}
        rows={q.data}
        getRowId={(c) => c.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No cities yet"
        emptyDescription="Add the first city to start building routes."
      />
      <CityDialog city={editing} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
