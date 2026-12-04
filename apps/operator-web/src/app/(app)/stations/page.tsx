'use client';
import { useState } from 'react';
import {
  Permission,
  useAuth,
  useCities,
  useCreateStation,
  useStations,
  useUpdateStation,
  type ApiError,
} from '@bus-it/api-client';
import {
  RECORD_STATUS_VALUES,
  createStationInput,
  updateStationInput,
  type StationDoc,
} from '@bus-it/shared';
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
import { RequirePermission } from '@/components/require-permission';

function StationDialog({
  station,
  open,
  onClose,
}: {
  station: StationDoc | null;
  open: boolean;
  onClose: () => void;
}) {
  const create = useCreateStation();
  const update = useUpdateStation();
  const cities = useCities();
  const [error, setError] = useState<string | null>(null);
  const editing = !!station;
  const createForm = useZodForm(createStationInput, {
    defaultValues: {
      shared: false,
      code: '',
      name: '',
      cityId: '',
      address: '',
      location: { lat: undefined as unknown as number, lng: undefined as unknown as number },
      isBoardingPoint: true,
      isParcelCounter: false,
    },
  });
  const editForm = useZodForm(updateStationInput, {
    values: station
      ? {
          stationId: station.id,
          name: station.name,
          address: station.address,
          location: { lat: station.location.latitude, lng: station.location.longitude },
          isBoardingPoint: station.isBoardingPoint,
          isParcelCounter: station.isParcelCounter,
          status: station.status,
        }
      : { stationId: 'x' },
  });
  const form = (editing ? editForm : createForm) as typeof createForm;
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      if (editing) await update.mutateAsync(v as never);
      else await create.mutateAsync(v);
      toast.success(editing ? 'Station updated' : 'Station created');
      onClose();
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent title={editing ? `Edit ${station.name}` : 'Add station'}>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <Alert tone="danger" className="sm:col-span-2">
              {error}
            </Alert>
          ) : null}
          {!editing ? (
            <>
              <Field
                label="Code"
                required
                hint="2-16 letters, digits, dashes"
                error={e.code?.message}
              >
                {(c) => <Input {...c} {...form.register('code')} />}
              </Field>
              <Field label="City" required error={e.cityId?.message}>
                {(c) => (
                  <Select {...c} {...form.register('cityId')}>
                    <option value="">Select city</option>
                    {(cities.data ?? []).map((ci) => (
                      <option key={ci.id} value={ci.id}>
                        {ci.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          ) : null}
          <Field label="Name" required error={e.name?.message}>
            {(c) => <Input {...c} {...form.register('name')} />}
          </Field>
          <Field label="Address" required error={e.address?.message}>
            {(c) => <Input {...c} {...form.register('address')} />}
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
          {editing ? (
            <Field label="Status">
              {(c) => (
                <Select {...c} {...form.register('status' as 'name')}>
                  {RECORD_STATUS_VALUES.map((s) => (
                    <option key={s} value={s}>
                      {humanizeEnum(s)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <div className="flex flex-col gap-2">
            <Checkbox label="Boarding point" {...form.register('isBoardingPoint')} />
            <Checkbox label="Parcel counter" {...form.register('isParcelCounter')} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending || update.isPending}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Stations() {
  const { operatorId } = useAuth();
  const q = useStations({ operatorId });
  const cities = useCities();
  const [editing, setEditing] = useState<StationDoc | null>(null);
  const [open, setOpen] = useState(false);
  const cityName = new Map((cities.data ?? []).map((c) => [c.id, c.name]));

  const columns: Column<StationDoc>[] = [
    { id: 'name', header: 'Station', sortValue: (s) => s.name.toLowerCase(), cell: (s) => s.name },
    { id: 'code', header: 'Code', cell: (s) => s.code },
    { id: 'city', header: 'City', cell: (s) => cityName.get(s.cityId) ?? s.cityId },
    {
      id: 'owner',
      header: 'Owner',
      cell: (s) => (s.operatorId ? 'Your station' : 'Shared terminus'),
    },
    { id: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.status} /> },
    {
      id: 'actions',
      header: 'Actions',
      cell: (s) =>
        s.operatorId ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setEditing(s);
              setOpen(true);
            }}
          >
            Edit<span className="sr-only"> {s.name}</span>
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Managed by platform</span>
        ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Stations"
        description="Boarding points used by your routes: shared termini plus your own stations."
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            Add station
          </Button>
        }
      />
      <DataTable
        caption="Stations"
        columns={columns}
        rows={q.data}
        getRowId={(s) => s.id}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No stations yet"
        emptyDescription="Add a station before creating routes."
      />
      <StationDialog station={editing} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export default function StationsPage() {
  return (
    <RequirePermission permission={Permission.STATION_MANAGE}>
      <Stations />
    </RequirePermission>
  );
}
