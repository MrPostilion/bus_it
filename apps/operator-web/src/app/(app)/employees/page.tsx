'use client';
import { useState } from 'react';
import {
  Permission,
  newIdempotencyKey,
  useAuth,
  useDeactivateEmployee,
  useEmployees,
  useInviteEmployee,
  useReactivateEmployee,
  useStations,
  useUpdateEmployee,
  type ApiError,
} from '@bus-it/api-client';
import {
  ASSIGNABLE_ROLES,
  inviteEmployeeInput,
  type EmployeeRole,
  type InviteEmployeeOutput,
  type OperatorEmployeeDoc,
} from '@bus-it/shared';
import {
  Alert,
  Button,
  ConfirmDialog,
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

function InviteDialog({
  open,
  onClose,
  roles,
}: {
  open: boolean;
  onClose: () => void;
  roles: EmployeeRole[];
}) {
  const { operatorId } = useAuth();
  const stations = useStations({ operatorId });
  const invite = useInviteEmployee();
  const [key, setKey] = useState(newIdempotencyKey);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<InviteEmployeeOutput | null>(null);
  const form = useZodForm(inviteEmployeeInput, {
    defaultValues: {
      role: roles[0] ?? 'TICKET_AGENT',
      displayName: '',
      email: '',
      phoneE164: '',
      idempotencyKey: key,
    },
  });
  const role = form.watch('role');
  const crew = role === 'DRIVER' || role === 'CONDUCTOR';
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const out = await invite.mutateAsync({ ...v, idempotencyKey: key });
      setKey(newIdempotencyKey());
      setDone(out);
      toast.success('Employee invited');
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  const close = () => {
    setDone(null);
    setError(null);
    form.reset();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? close() : undefined)}>
      <DialogContent
        title="Invite employee"
        description="Office staff sign in with email and password; drivers and conductors sign in by phone."
      >
        {done ? (
          <div className="flex flex-col gap-3">
            <Alert tone="success">Employee created.</Alert>
            {done.passwordSetupLink ? (
              <Alert tone="info" title="Password setup link (share securely, shown once)">
                <code className="select-all break-all text-xs">{done.passwordSetupLink}</code>
              </Alert>
            ) : null}
            <Button onClick={close}>Done</Button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="grid gap-4">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Field label="Role" required error={e.role?.message}>
              {(c) => (
                <Select {...c} {...form.register('role')}>
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {humanizeEnum(r)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Full name" required error={e.displayName?.message}>
              {(c) => <Input {...c} {...form.register('displayName')} />}
            </Field>
            {crew ? (
              <Field
                label="Phone"
                required
                hint="E.164, e.g. +260971234567"
                error={e.phoneE164?.message}
              >
                {(c) => <Input {...c} type="tel" {...form.register('phoneE164')} />}
              </Field>
            ) : (
              <Field label="Email" required error={e.email?.message}>
                {(c) => <Input {...c} type="email" {...form.register('email')} />}
              </Field>
            )}
            <Field label="Employee number" error={e.employeeNumber?.message}>
              {(c) => <Input {...c} {...form.register('employeeNumber')} />}
            </Field>
            <Field label="Home station" error={e.homeStationId?.message}>
              {(c) => (
                <Select {...c} {...form.register('homeStationId')}>
                  <option value="">None</option>
                  {(stations.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" loading={invite.isPending}>
                Send invite
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({
  employee,
  roles,
  onClose,
}: {
  employee: OperatorEmployeeDoc | null;
  roles: EmployeeRole[];
  onClose: () => void;
}) {
  const update = useUpdateEmployee();
  const [role, setRole] = useState<EmployeeRole | ''>('');
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      open={!!employee}
      onOpenChange={(o) => {
        if (!o) {
          setError(null);
          setRole('');
          onClose();
        }
      }}
      title={`Change role for ${employee?.displayName ?? ''}`}
      description={
        <div className="flex flex-col gap-3">
          <p>The person must sign in again after a role change.</p>
          <Field label="New role" required>
            {(c) => (
              <Select
                {...c}
                value={role || employee?.role || ''}
                onChange={(ev) => setRole(ev.target.value as EmployeeRole)}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {humanizeEnum(r)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      }
      confirmLabel="Change role"
      loading={update.isPending}
      error={error}
      onConfirm={async () => {
        if (!employee) return;
        const next = (role || employee.role) as EmployeeRole;
        try {
          await update.mutateAsync({ uid: employee.uid, role: next });
          toast.success('Role updated');
          setRole('');
          onClose();
        } catch (e) {
          setError((e as ApiError).message);
        }
      }}
    />
  );
}

function Employees() {
  const auth = useAuth();
  const q = useEmployees(auth.operatorId);
  const canManage = auth.has(Permission.EMPLOYEE_MANAGE);
  const roles = (auth.role ? ASSIGNABLE_ROLES[auth.role] : []).filter(
    (r): r is EmployeeRole => r !== 'PLATFORM_SUPER_ADMIN' && r !== 'PLATFORM_SUPPORT',
  );
  const [inviting, setInviting] = useState(false);
  const [roleFor, setRoleFor] = useState<OperatorEmployeeDoc | null>(null);
  const [statusFor, setStatusFor] = useState<OperatorEmployeeDoc | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const deactivate = useDeactivateEmployee();
  const reactivate = useReactivateEmployee();

  const columns: Column<OperatorEmployeeDoc>[] = [
    {
      id: 'name',
      header: 'Name',
      sortValue: (x) => x.displayName.toLowerCase(),
      cell: (x) => x.displayName,
    },
    { id: 'role', header: 'Role', sortValue: (x) => x.role, cell: (x) => humanizeEnum(x.role) },
    { id: 'contact', header: 'Contact', cell: (x) => x.email ?? x.phoneE164 ?? '-' },
    { id: 'number', header: 'Employee no.', cell: (x) => x.employeeNumber ?? '-' },
    {
      id: 'status',
      header: 'Status',
      sortValue: (x) => x.status,
      cell: (x) => <StatusBadge status={x.status} />,
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            cell: (x: OperatorEmployeeDoc) =>
              x.uid === auth.user?.uid ? (
                <span className="text-xs text-muted-foreground">You</span>
              ) : (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setRoleFor(x)}>
                    Role<span className="sr-only"> for {x.displayName}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant={x.status === 'DEACTIVATED' ? 'accent' : 'outline'}
                    onClick={() => setStatusFor(x)}
                  >
                    {x.status === 'DEACTIVATED' ? 'Activate' : 'Deactivate'}
                    <span className="sr-only"> {x.displayName}</span>
                  </Button>
                </div>
              ),
          },
        ]
      : []),
  ];

  const activating = statusFor?.status === 'DEACTIVATED';
  return (
    <>
      <PageHeader
        title="Employees"
        description="Staff who work for your company."
        actions={
          canManage ? <Button onClick={() => setInviting(true)}>Invite employee</Button> : null
        }
      />
      {!canManage ? (
        <Alert tone="info" className="mb-4">
          Only operator administrators can add or change employees.
        </Alert>
      ) : null}
      <DataTable
        caption="Employees"
        columns={columns}
        rows={q.data}
        getRowId={(x) => x.uid}
        loading={q.isLoading}
        error={q.error ? { message: q.error.message, correlationId: q.error.correlationId } : null}
        onRetry={() => void q.refetch()}
        emptyTitle="No employees yet"
      />
      {canManage ? (
        <InviteDialog open={inviting} onClose={() => setInviting(false)} roles={roles} />
      ) : null}
      <RoleDialog employee={roleFor} roles={roles} onClose={() => setRoleFor(null)} />
      <ConfirmDialog
        open={!!statusFor}
        onOpenChange={(o) => {
          if (!o) {
            setStatusFor(null);
            setStatusError(null);
          }
        }}
        title={`${activating ? 'Reactivate' : 'Deactivate'} ${statusFor?.displayName ?? ''}?`}
        description={
          activating
            ? 'They will be able to sign in again.'
            : 'They will be signed out and cannot sign in until reactivated. Any open cashier shift is closed.'
        }
        confirmLabel={activating ? 'Reactivate' : 'Deactivate'}
        tone={activating ? 'default' : 'danger'}
        reasonLabel="Reason"
        loading={deactivate.isPending || reactivate.isPending}
        error={statusError}
        onConfirm={async (reason) => {
          if (!statusFor) return;
          try {
            if (activating) await reactivate.mutateAsync({ uid: statusFor.uid, reason });
            else await deactivate.mutateAsync({ uid: statusFor.uid, reason });
            toast.success(activating ? 'Employee reactivated' : 'Employee deactivated');
            setStatusFor(null);
          } catch (e) {
            setStatusError((e as ApiError).message);
          }
        }}
      />
    </>
  );
}

export default function EmployeesPage() {
  return (
    <RequirePermission permission={Permission.EMPLOYEE_READ}>
      <Employees />
    </RequirePermission>
  );
}
