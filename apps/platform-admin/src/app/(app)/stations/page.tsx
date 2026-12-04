'use client';
import { useMemo, useState } from 'react';
import {
  Permission,
  useAuth,
  useCities,
  useCreateStation,
  useOperators,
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

function CreateStationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateStation();
  const cities = useCities();
  const operators = useOperators('ACTIVE');
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(createStationInput, {
    defaultValues: {
      shared: true,
      code: '',
      name: '',
      cityId: '',
      address: '',
      location: { lat: undefined as unknown as number, lng: undefined as unknown as number },
      isBoardingPoint: true,
      isParcelCounter: false,
    },
  });
  const shared = form.watch('shared');
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await create.mutateAsync(v.shared ? { ...v, targetOperatorId: undefined } : v);
      toast.success('Station created');
      form.reset();
      onClose();
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent title="Add station">
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <Alert tone="danger" className="sm:col-span-2">
              {error}
            </Alert>
          ) : null}
          <div className="sm:col-span-2">
            <Checkbox
              label="Shared public terminus (curated by the platform)"
              {...form.register('shared')}
            />
          </div>
          {!shared ? (
            <Field
              label="Operator"
              required
              error={e.targetOperatorId?.message}
              className="sm:col-span-2"
            >
              {(c) => (
                <Select {...c} {...form.register('targetOperatorId')}>
                  <option value="">Select operator</option>
                  {(operators.data ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <Field label="Code" required hint="2-16 letters, digits, dashes" error={e.code?.message}>
            {(c) => <Input {...c} {...form.register('code')} />}
          </Field>
          <Field label="Name" required error={e.name?.message}>
            {(c) => <Input {...c} {...form.register('name')} />}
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
          <Checkbox label="Boarding point" {...form.register('isBoardingPoint')} />
          <Checkbox label="Parcel counter" {...form.register('isParcelCounter')} />
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create station
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditStationDialog({
  station,
  onClose,
}: {
  station: StationDoc | null;
  onClose: () => void;
}) {
  const update = useUpdateStation();
  const [error, setError] = useState<string | null>(null);
  const form = useZodForm(updateStationInput, {
    values: station
      ? {
          stationId: station.id,
          ...(station.operatorId ? { targetOperatorId: station.operatorId } : {}),
          name: station.name,
          address: station.address,
          location: { lat: station.location.latitude, lng: station.location.longitude },
          isBoardingPoint: station.isBoardingPoint,
          isParcelCounter: station.isParcelCounter,
          status: station.status,
        }
      : { stationId: 'x' },
  });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await update.mutateAsync(v);
      toast.success('Station updated');
      onClose();
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  return (
    <Dialog open={!!station} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent title={`Edit ${station?.name ?? 'station'}`}>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <Alert tone="danger" className="sm:col-span-2">
              {error}
            </Alert>
          ) : null}
          <Field label="Name" required error={e.name?.message}>
            {(c) => <Input {...c} {...form.register('name')} />}
          </Field>
          <Field label="Address" required error={e.address?.message}>
            {(c) => <Input {...c} {...form.register('address')} />}
          </Field>
          <Field label="Latitude" error={e.location?.lat?.message}>
            {(c) => (
              <Input
                {...c}
                type="number"
                step="any"
                {...form.register('location.lat', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Longitude" error={e.location?.lng?.message}>
            {(c) => (
              <Input
                {...c}
                type="number"
                step="any"
                {...form.register('location.lng', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Status">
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
          <div className="flex flex-col justify-end gap-2">
            <Checkbox label="Boarding point" {...form.register('isBoardingPoint')} />
            <Checkbox label="Parcel counter" {...form.register('isParcelCounter')} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={update.isPending}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function StationsPage() {
  const auth = useAuth();
  const canManage = auth.has(Permission.STATION_MANAGE);
  const stations = useStations({ all: true });
  const cities = useCities();
  const operators = useOperators();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<StationDoc | null>(null);
  const cityName = useMemo(
    () => new Map((cities.data ?? []).map((c) => [c.id, c.name])),
    [cities.data],
  );
  const opName = useMemo(
    () => new Map((operators.data ?? []).map((o) => [o.id, o.name])),
    [operators.data],
  );

  const columns: Column<StationDoc>[] = [
    { id: 'name', header: 'Station', sortValue: (s) => s.name.toLowerCase(), cell: (s) => s.name },
    { id: 'code', header: 'Code', cell: (s) => s.code },
    {
      id: 'city',
      header: 'City',
      sortValue: (s) => cityName.get(s.cityId) ?? s.cityId,
      cell: (s) => cityName.get(s.cityId) ?? s.cityId,
    },
    {
      id: 'owner',
      header: 'Owner',
      cell: (s) => (s.operatorId ? (opName.get(s.operatorId) ?? s.operatorId) : 'Shared terminus'),
    },
    {
      id: 'flags',
      header: 'Services',
      cell: (s) =>
        [s.isBoardingPoint ? 'Boarding' : null, s.isParcelCounter ? 'Parcels' : null]
          .filter(Boolean)
          .join(', ') || '-',
    },
    { id: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.status} /> },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (s: StationDoc) => (
              <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
                Edit<span className="sr-only"> {s.name}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <RequirePermission permission={Permission.PLATFORM_DASHBOARD_READ}>
      <PageHeader
        title="Stations"
        description="Shared termini and operator stations."
        actions={canManage ? <Button onClick={() => setCreating(true)}>Add station</Button> : null}
      />
      <DataTable
        caption="Stations"
        columns={columns}
        rows={stations.data}
        getRowId={(s) => s.id}
        loading={stations.isLoading}
        error={
          stations.error
            ? { message: stations.error.message, correlationId: stations.error.correlationId }
            : null
        }
        onRetry={() => void stations.refetch()}
        emptyTitle="No stations yet"
      />
      <CreateStationDialog open={creating} onClose={() => setCreating(false)} />
      <EditStationDialog station={editing} onClose={() => setEditing(null)} />
    </RequirePermission>
  );
}
