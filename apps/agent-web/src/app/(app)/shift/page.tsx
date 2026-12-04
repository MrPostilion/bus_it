'use client';
import { useState } from 'react';
import {
  Permission,
  useAgentOpenShift,
  useAuth,
  useCloseShift,
  useOpenShift,
  useStations,
  type ApiError,
} from '@bus-it/api-client';
import { addMinor, formatZmw, subtractMinor } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  LusakaTime,
  MoneyInput,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  toast,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

export default function ShiftPage() {
  const auth = useAuth();
  const { operatorId } = auth;
  const shift = useAgentOpenShift(auth.user?.uid);
  const stations = useStations({ operatorId });
  const openShift = useOpenShift();
  const closeShift = useCloseShift();

  const [stationId, setStationId] = useState('');
  const [floatMinor, setFloatMinor] = useState<number | null>(null);
  const [declaredMinor, setDeclaredMinor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const s = shift.data;
  const expected = s ? addMinor(s.openingFloatMinor, s.cashSalesMinor) : 0;
  const variance = declaredMinor === null ? null : subtractMinor(declaredMinor, expected);
  const stationName = new Map((stations.data ?? []).map((x) => [x.id, x.name]));

  const open = async () => {
    setError(null);
    if (!stationId) {
      setError('Choose a station.');
      return;
    }
    if (floatMinor === null) {
      setError('Enter the opening float in Kwacha.');
      return;
    }
    try {
      await openShift.mutateAsync({
        stationId,
        openingFloatMinor: floatMinor,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success('Shift opened');
      setFloatMinor(null);
    } catch (err) {
      setError((err as ApiError).message);
    }
  };

  const close = async () => {
    setError(null);
    if (!s) return;
    if (declaredMinor === null) {
      setError('Enter the declared cash amount.');
      return;
    }
    try {
      const out = await closeShift.mutateAsync({
        shiftId: s.id,
        declaredCashMinor: declaredMinor,
      });
      toast.success(
        out.varianceMinor === 0
          ? 'Shift closed and balanced'
          : `Shift closed with a variance of ${formatZmw(out.varianceMinor)}`,
      );
      setDeclaredMinor(null);
    } catch (err) {
      setError((err as ApiError).message);
    }
  };

  return (
    <RequirePermission permission={Permission.CASHIER_SHIFT_OPERATE}>
      <PageHeader
        title="My shift"
        description="Counter sales are recorded against your open shift."
      />

      {error ? (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      ) : null}

      {shift.isLoading ? null : s ? (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Status"
              value={<StatusBadge status={s.status} />}
              hint={<LusakaTime value={s.openedAt} />}
            />
            <StatCard label="Opening float" value={formatZmw(s.openingFloatMinor)} />
            <StatCard label="Cash sales" value={formatZmw(s.cashSalesMinor)} />
            <StatCard label="Tickets sold" value={s.ticketsSold} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Shift details</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <dt className="text-muted-foreground">Station</dt>
                  <dd className="font-medium">{stationName.get(s.stationId) ?? s.stationId}</dd>
                  <dt className="text-muted-foreground">Opened</dt>
                  <dd className="font-medium">
                    <LusakaTime value={s.openedAt} />
                  </dd>
                  <dt className="text-muted-foreground">Mobile money sales</dt>
                  <dd className="text-right font-medium tabular-nums">
                    {formatZmw(s.mobileMoneySalesMinor)}
                  </dd>
                  <dt className="text-muted-foreground">Parcels registered</dt>
                  <dd className="text-right font-medium tabular-nums">{s.parcelsRegistered}</dd>
                  <dt className="font-semibold">Expected cash</dt>
                  <dd className="text-right font-semibold tabular-nums">{formatZmw(expected)}</dd>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Close shift</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Count the till and enter the declared amount. A manager reconciles afterwards.
                </p>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Field label="Declared cash" required hint="Kwacha counted in the till.">
                  {(c) => (
                    <MoneyInput
                      {...c}
                      valueMinor={declaredMinor}
                      onChangeMinor={setDeclaredMinor}
                    />
                  )}
                </Field>
                <p className="text-sm">
                  Variance:{' '}
                  <span className="font-semibold tabular-nums">
                    {variance === null ? '-' : formatZmw(variance)}
                  </span>
                </p>
                <Button onClick={() => void close()} loading={closeShift.isPending}>
                  Close shift
                </Button>
              </CardContent>
            </Card>
          </div>
        </>
      ) : (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle>Open a shift</CardTitle>
            <p className="text-sm text-muted-foreground">
              No shift is open. Counter sales are blocked until you open one.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Field label="Station" required>
              {(c) => (
                <Select {...c} value={stationId} onChange={(e) => setStationId(e.target.value)}>
                  <option value="">Select station</option>
                  {(stations.data ?? [])
                    .filter((x) => x.status === 'ACTIVE')
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label="Opening float" required hint="Kwacha; stored as integer ngwee.">
              {(c) => <MoneyInput {...c} valueMinor={floatMinor} onChangeMinor={setFloatMinor} />}
            </Field>
            <Button onClick={() => void open()} loading={openShift.isPending}>
              Open shift
            </Button>
          </CardContent>
        </Card>
      )}
    </RequirePermission>
  );
}
