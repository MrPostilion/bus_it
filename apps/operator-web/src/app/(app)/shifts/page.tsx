'use client';
import { useState } from 'react';
import {
  Permission,
  useAuth,
  useCashierShifts,
  useCloseShift,
  useOpenShift,
  useReconcileShift,
  useStations,
  type ApiError,
} from '@bus-it/api-client';
import { addMinor, formatZmw, subtractMinor, type CashierShiftDoc } from '@bus-it/shared';
import {
  Alert,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  Field,
  LusakaTime,
  MoneyInput,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  humanizeEnum,
  toast,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

export default function ShiftsPage() {
  const { operatorId, has } = useAuth();
  const shifts = useCashierShifts(operatorId);
  const stations = useStations({ operatorId });
  const openShift = useOpenShift();
  const closeShift = useCloseShift();
  const reconcile = useReconcileShift();

  const [openDialog, setOpenDialog] = useState(false);
  const [stationId, setStationId] = useState('');
  const [floatMinor, setFloatMinor] = useState<number | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const [closeTarget, setCloseTarget] = useState<CashierShiftDoc | null>(null);
  const [declaredMinor, setDeclaredMinor] = useState<number | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);

  const [reconcileTarget, setReconcileTarget] = useState<CashierShiftDoc | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);

  const canOperate = has(Permission.CASHIER_SHIFT_OPERATE);
  const canReconcile = has(Permission.CASHIER_SHIFT_RECONCILE);
  const stationName = new Map((stations.data ?? []).map((s) => [s.id, s.name]));
  const rows = shifts.data ?? [];
  const openCount = rows.filter((s) => s.status === 'OPEN').length;
  const cashOnHand = rows
    .filter((s) => s.status === 'OPEN')
    .reduce((sum, s) => addMinor(sum, s.openingFloatMinor, s.cashSalesMinor), 0);

  const expectedFor = (s: CashierShiftDoc) => addMinor(s.openingFloatMinor, s.cashSalesMinor);

  const columns: Column<CashierShiftDoc>[] = [
    {
      id: 'opened',
      header: 'Opened (CAT)',
      sortValue: (s) => String(s.openedAt),
      cell: (s) => <LusakaTime value={s.openedAt} />,
    },
    {
      id: 'station',
      header: 'Station',
      cell: (s) => stationName.get(s.stationId) ?? s.stationId,
    },
    { id: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.status} /> },
    {
      id: 'float',
      header: 'Opening float',
      sortValue: (s) => s.openingFloatMinor,
      cell: (s) => <span className="tabular-nums">{formatZmw(s.openingFloatMinor)}</span>,
    },
    {
      id: 'cash',
      header: 'Cash sales',
      sortValue: (s) => s.cashSalesMinor,
      cell: (s) => <span className="tabular-nums">{formatZmw(s.cashSalesMinor)}</span>,
    },
    {
      id: 'mobile',
      header: 'Mobile money',
      sortValue: (s) => s.mobileMoneySalesMinor,
      cell: (s) => <span className="tabular-nums">{formatZmw(s.mobileMoneySalesMinor)}</span>,
    },
    {
      id: 'tickets',
      header: 'Tickets',
      sortValue: (s) => s.ticketsSold,
      cell: (s) => <span className="tabular-nums">{s.ticketsSold}</span>,
    },
    {
      id: 'declared',
      header: 'Declared',
      cell: (s) =>
        s.declaredCashMinor === null ? (
          <span className="text-muted-foreground">-</span>
        ) : (
          <span className="tabular-nums">{formatZmw(s.declaredCashMinor)}</span>
        ),
    },
    {
      id: 'variance',
      header: 'Variance',
      sortValue: (s) => s.varianceMinor ?? 0,
      cell: (s) =>
        s.varianceMinor === null ? (
          <span className="text-muted-foreground">-</span>
        ) : (
          <span
            className={
              s.varianceMinor === 0
                ? 'tabular-nums'
                : s.varianceMinor < 0
                  ? 'tabular-nums font-semibold text-red-800'
                  : 'tabular-nums font-semibold text-amber-900'
            }
          >
            {formatZmw(s.varianceMinor)}
          </span>
        ),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: (s) => (
        <div className="flex flex-wrap gap-2">
          {canOperate && s.status === 'OPEN' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCloseTarget(s);
                setDeclaredMinor(null);
                setCloseError(null);
              }}
            >
              Close shift
            </Button>
          ) : null}
          {canReconcile && s.status === 'CLOSED' ? (
            <Button
              size="sm"
              onClick={() => {
                setReconcileTarget(s);
                setReconcileError(null);
              }}
            >
              Reconcile
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <RequirePermission permission={Permission.CASHIER_SHIFT_RECONCILE}>
      <PageHeader
        title="Cashier shifts"
        description="Opening floats, cash sales and end-of-shift reconciliation."
        actions={
          canOperate ? (
            <Button
              onClick={() => {
                setOpenDialog(true);
                setOpenError(null);
              }}
            >
              Open shift
            </Button>
          ) : null
        }
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard label="Open shifts" value={openCount} loading={shifts.isLoading} />
        <StatCard
          label="Cash on hand (open shifts)"
          value={formatZmw(cashOnHand)}
          hint="Opening float plus cash sales"
          loading={shifts.isLoading}
        />
        <StatCard label="Shifts listed" value={rows.length} loading={shifts.isLoading} />
      </div>

      {!canOperate ? (
        <Alert tone="info" title="Opening and closing shifts" className="mb-4">
          Your role reconciles shifts. Opening and closing a till is done by ticket agents in the
          agent portal.
        </Alert>
      ) : null}

      <DataTable
        caption="Cashier shifts"
        columns={columns}
        rows={shifts.data}
        getRowId={(s) => s.id}
        loading={shifts.isLoading}
        error={
          shifts.error
            ? { message: shifts.error.message, correlationId: shifts.error.correlationId }
            : null
        }
        onRetry={() => void shifts.refetch()}
        emptyTitle="No shifts yet"
        emptyDescription="Agents open a shift before taking cash at the counter."
      />

      <Dialog
        open={openDialog}
        onOpenChange={(o) => {
          setOpenDialog(o);
          if (!o) setOpenError(null);
        }}
      >
        <DialogContent title="Open shift" description="Record the float you start the till with.">
          <form
            className="flex flex-col gap-3"
            noValidate
            onSubmit={(ev) => {
              ev.preventDefault();
              setOpenError(null);
              if (!stationId) {
                setOpenError('Choose a station.');
                return;
              }
              if (floatMinor === null) {
                setOpenError('Enter the opening float in Kwacha.');
                return;
              }
              void openShift
                .mutateAsync({
                  stationId,
                  openingFloatMinor: floatMinor,
                  idempotencyKey: crypto.randomUUID(),
                })
                .then(() => {
                  toast.success('Shift opened');
                  setOpenDialog(false);
                  setStationId('');
                  setFloatMinor(null);
                })
                .catch((err: ApiError) => setOpenError(err.message));
            }}
          >
            {openError ? <Alert tone="danger">{openError}</Alert> : null}
            <Field label="Station" required>
              {(c) => (
                <Select {...c} value={stationId} onChange={(e) => setStationId(e.target.value)}>
                  <option value="">Select station</option>
                  {(stations.data ?? [])
                    .filter((s) => s.status === 'ACTIVE')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label="Opening float" required hint="Kwacha; stored as integer ngwee.">
              {(c) => (
                <MoneyInput
                  {...c}
                  valueMinor={floatMinor}
                  onChangeMinor={setFloatMinor}
                  placeholder="0.00"
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpenDialog(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={openShift.isPending}>
                Open shift
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!closeTarget}
        onOpenChange={(o) => {
          if (!o) {
            setCloseTarget(null);
            setCloseError(null);
          }
        }}
      >
        <DialogContent
          title="Close shift"
          description="Count the cash in the till and enter the declared amount."
        >
          {closeTarget ? (
            <form
              className="flex flex-col gap-3"
              noValidate
              onSubmit={(ev) => {
                ev.preventDefault();
                setCloseError(null);
                if (declaredMinor === null) {
                  setCloseError('Enter the declared cash amount.');
                  return;
                }
                void closeShift
                  .mutateAsync({ shiftId: closeTarget.id, declaredCashMinor: declaredMinor })
                  .then((out) => {
                    toast.success(
                      out.varianceMinor === 0
                        ? 'Shift closed and balanced'
                        : `Shift closed with a variance of ${formatZmw(out.varianceMinor)}`,
                    );
                    setCloseTarget(null);
                  })
                  .catch((err: ApiError) => setCloseError(err.message));
              }}
            >
              {closeError ? <Alert tone="danger">{closeError}</Alert> : null}
              <dl className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 text-sm">
                <dt className="text-muted-foreground">Opening float</dt>
                <dd className="text-right tabular-nums">
                  {formatZmw(closeTarget.openingFloatMinor)}
                </dd>
                <dt className="text-muted-foreground">Cash sales</dt>
                <dd className="text-right tabular-nums">{formatZmw(closeTarget.cashSalesMinor)}</dd>
                <dt className="font-semibold">Expected cash</dt>
                <dd className="text-right font-semibold tabular-nums">
                  {formatZmw(expectedFor(closeTarget))}
                </dd>
                <dt className="text-muted-foreground">Variance</dt>
                <dd className="text-right tabular-nums">
                  {declaredMinor === null
                    ? '-'
                    : formatZmw(subtractMinor(declaredMinor, expectedFor(closeTarget)))}
                </dd>
              </dl>
              <Field label="Declared cash" required hint="Kwacha counted in the till.">
                {(c) => (
                  <MoneyInput
                    {...c}
                    valueMinor={declaredMinor}
                    onChangeMinor={setDeclaredMinor}
                    placeholder="0.00"
                  />
                )}
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setCloseTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={closeShift.isPending}>
                  Close shift
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!reconcileTarget}
        onOpenChange={(o) => {
          if (!o) {
            setReconcileTarget(null);
            setReconcileError(null);
          }
        }}
        title={`Reconcile shift opened ${reconcileTarget ? humanizeEnum(reconcileTarget.status).toLowerCase() : ''}?`}
        description={
          reconcileTarget
            ? `Declared ${formatZmw(reconcileTarget.declaredCashMinor ?? 0)} against expected ${formatZmw(expectedFor(reconcileTarget))}.`
            : undefined
        }
        confirmLabel="Reconcile"
        loading={reconcile.isPending}
        error={reconcileError}
        onConfirm={async () => {
          if (!reconcileTarget) return;
          try {
            await reconcile.mutateAsync({ shiftId: reconcileTarget.id });
            toast.success('Shift reconciled');
            setReconcileTarget(null);
          } catch (err) {
            setReconcileError((err as ApiError).message);
          }
        }}
      />
    </RequirePermission>
  );
}
