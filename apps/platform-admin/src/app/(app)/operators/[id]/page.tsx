'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Permission,
  useApproveOperator,
  useAuth,
  useEmployees,
  useOperator,
  useReactivateOperator,
  useSuspendOperator,
  type ApiError,
} from '@bus-it/api-client';
import type { OperatorEmployeeDoc } from '@bus-it/shared';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  DataTable,
  ErrorState,
  LusakaTime,
  PageHeader,
  SkeletonBlock,
  StatusBadge,
  humanizeEnum,
  toast,
  type Column,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

type Action = 'approve' | 'suspend' | 'reactivate';

const employeeColumns: Column<OperatorEmployeeDoc>[] = [
  {
    id: 'name',
    header: 'Name',
    sortValue: (e) => e.displayName.toLowerCase(),
    cell: (e) => e.displayName,
  },
  { id: 'role', header: 'Role', cell: (e) => humanizeEnum(e.role) },
  { id: 'contact', header: 'Contact', cell: (e) => e.email ?? e.phoneE164 ?? '-' },
  { id: 'status', header: 'Status', cell: (e) => <StatusBadge status={e.status} /> },
];

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || '-'}</dd>
    </div>
  );
}

function OperatorDetail({ id }: { id: string }) {
  const auth = useAuth();
  const op = useOperator(id);
  const employees = useEmployees(id);
  const [action, setAction] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const approve = useApproveOperator();
  const suspend = useSuspendOperator();
  const reactivate = useReactivateOperator();
  const busy = approve.isPending || suspend.isPending || reactivate.isPending;

  if (op.isLoading) return <SkeletonBlock lines={6} label="Loading operator" />;
  if (op.error)
    return (
      <ErrorState
        message={op.error.message}
        correlationId={op.error.correlationId}
        onRetry={() => void op.refetch()}
      />
    );
  const o = op.data;
  if (!o) return <ErrorState title="Operator not found" message="It may have been removed." />;

  const run = async (reason: string) => {
    setActionError(null);
    try {
      if (action === 'approve')
        await approve.mutateAsync({ operatorId: id, note: reason || undefined });
      if (action === 'suspend') await suspend.mutateAsync({ operatorId: id, reason });
      if (action === 'reactivate') await reactivate.mutateAsync({ operatorId: id, reason });
      toast.success('Operator updated');
      setAction(null);
    } catch (e) {
      setActionError((e as ApiError).message);
    }
  };

  const canApprove = auth.has(Permission.OPERATOR_APPROVE) && o.status === 'PENDING_APPROVAL';
  const canSuspend = auth.has(Permission.OPERATOR_SUSPEND) && o.status === 'ACTIVE';
  const canReactivate =
    auth.has(Permission.OPERATOR_SUSPEND) &&
    (o.status === 'SUSPENDED' || o.status === 'DEACTIVATED');

  const dialog = {
    approve: {
      title: 'Approve and activate operator?',
      body: `${o.name} will become ACTIVE and its administrator will be able to sign in and manage the fleet.`,
      confirm: 'Approve and activate',
      tone: 'default' as const,
      reasonLabel: undefined,
    },
    suspend: {
      title: 'Suspend operator?',
      body: `${o.name} will not be able to sell or schedule until reactivated.`,
      confirm: 'Suspend',
      tone: 'danger' as const,
      reasonLabel: 'Reason for suspension',
    },
    reactivate: {
      title: 'Reactivate operator?',
      body: `${o.name} will become ACTIVE again.`,
      confirm: 'Reactivate',
      tone: 'default' as const,
      reasonLabel: 'Reason for reactivation',
    },
  }[action ?? 'approve'];

  return (
    <>
      <PageHeader
        title={o.name}
        description={
          <span className="inline-flex items-center gap-2">
            <StatusBadge status={o.status} /> {o.tradingName ? `Trading as ${o.tradingName}` : null}
          </span>
        }
        actions={
          <>
            {canApprove ? (
              <Button variant="accent" onClick={() => setAction('approve')}>
                Approve
              </Button>
            ) : null}
            {canReactivate ? (
              <Button variant="accent" onClick={() => setAction('reactivate')}>
                Activate
              </Button>
            ) : null}
            {canSuspend ? (
              <Button variant="danger" onClick={() => setAction('suspend')}>
                Suspend
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href="/operators">Back</Link>
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Slug">{o.slug}</Detail>
              <Detail label="PACRA registration">{o.registrationNumber}</Detail>
              <Detail label="TPIN">{o.tpin}</Detail>
              <Detail label="RTSA permit">{o.roadServicePermitNumber}</Detail>
              <Detail label="Email">{o.contactEmail}</Detail>
              <Detail label="Phone">{o.contactPhoneE164}</Detail>
              <Detail label="Address">{o.physicalAddress}</Detail>
              <Detail label="Registered">
                <LusakaTime value={o.createdAt} />
              </Detail>
              <Detail label="Approved">
                <LusakaTime value={o.approvedAt} />
              </Detail>
              <Detail label="Status note">{o.statusReason}</Detail>
              <Detail label="Online booking closes">{`${o.settings.onlineBookingCloseMinutes} min before departure`}</Detail>
              <Detail label="Booking opens">{`${o.settings.bookingOpenDaysAhead} days ahead`}</Detail>
            </dl>
          </CardContent>
        </Card>
        <section aria-labelledby="emp-heading" className="flex flex-col gap-3">
          <h2 id="emp-heading" className="text-lg font-semibold text-navy-900">
            Employees (read-only)
          </h2>
          <DataTable
            caption={`Employees of ${o.name}`}
            columns={employeeColumns}
            rows={employees.data}
            getRowId={(e) => e.uid}
            loading={employees.isLoading}
            error={
              employees.error
                ? { message: employees.error.message, correlationId: employees.error.correlationId }
                : null
            }
            onRetry={() => void employees.refetch()}
            emptyTitle="No employees yet"
          />
        </section>
      </div>
      <ConfirmDialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAction(null);
            setActionError(null);
          }
        }}
        title={dialog.title}
        description={dialog.body}
        confirmLabel={dialog.confirm}
        tone={dialog.tone}
        {...(dialog.reasonLabel ? { reasonLabel: dialog.reasonLabel } : {})}
        loading={busy}
        error={actionError}
        onConfirm={run}
      />
    </>
  );
}

export default function OperatorDetailPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequirePermission permission={Permission.OPERATOR_READ}>
      <OperatorDetail id={id} />
    </RequirePermission>
  );
}
