'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Permission, useBus, useSetBusStatus, type ApiError } from '@bus-it/api-client';
import { BUS_STATUS_VALUES, type BusStatus } from '@bus-it/shared';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  Select,
  SkeletonBlock,
  StatusBadge,
  humanizeEnum,
  toast,
} from '@bus-it/ui';
import { BusForm } from '@/components/bus-form';
import { RequirePermission } from '@/components/require-permission';

export default function EditBusPage() {
  const { id } = useParams<{ id: string }>();
  const q = useBus(id);
  const setStatus = useSetBusStatus();
  const [next, setNext] = useState<BusStatus | ''>('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bus = q.data;
  return (
    <RequirePermission permission={Permission.FLEET_MANAGE}>
      <PageHeader
        title={bus ? `Bus ${bus.fleetNumber}` : 'Bus'}
        description={bus ? <StatusBadge status={bus.status} /> : undefined}
      />
      {q.isLoading ? <SkeletonBlock lines={6} /> : null}
      {q.error ? <ErrorState message={q.error.message} onRetry={() => void q.refetch()} /> : null}
      {q.data === null ? (
        <ErrorState
          title="Bus not found"
          message="It may belong to another operator or was removed."
        />
      ) : null}
      {bus ? (
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-3">
              <Field label="Change status to">
                {(c) => (
                  <Select
                    {...c}
                    value={next}
                    onChange={(e) => setNext(e.target.value as BusStatus)}
                    className="w-56"
                  >
                    <option value="">Select status</option>
                    {BUS_STATUS_VALUES.filter((s) => s !== bus.status).map((s) => (
                      <option key={s} value={s}>
                        {humanizeEnum(s)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Button variant="outline" disabled={!next} onClick={() => setOpen(true)}>
                Change status
              </Button>
            </CardContent>
          </Card>
          <BusForm key={bus.id} existing={bus} />
        </div>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setError(null);
        }}
        title={`Set bus to ${next ? humanizeEnum(next).toLowerCase() : ''}?`}
        description="Buses with upcoming trips cannot leave the active state."
        reasonLabel="Reason"
        tone={next === 'RETIRED' || next === 'OUT_OF_SERVICE' ? 'danger' : 'default'}
        confirmLabel="Change status"
        loading={setStatus.isPending}
        error={error}
        onConfirm={async (reason) => {
          if (!next) return;
          try {
            await setStatus.mutateAsync({ busId: id, status: next, reason });
            toast.success('Bus status updated');
            setOpen(false);
            setNext('');
          } catch (e) {
            setError((e as ApiError).message);
          }
        }}
      />
    </RequirePermission>
  );
}
