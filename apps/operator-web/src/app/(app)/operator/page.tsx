'use client';
import { useState } from 'react';
import {
  Permission,
  useAuth,
  useOperator,
  useUpdateOperator,
  type ApiError,
} from '@bus-it/api-client';
import { updateOperatorInput, type OperatorDoc } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorState,
  Field,
  Input,
  LusakaTime,
  PageHeader,
  SkeletonBlock,
  StatusBadge,
  Textarea,
  toast,
  useZodForm,
} from '@bus-it/ui';

function ProfileForm({ op }: { op: OperatorDoc }) {
  const update = useUpdateOperator();
  const [error, setError] = useState<string | null>(null);
  // Operator admins edit their own operator; slug and registration number are platform-only edits.
  const form = useZodForm(updateOperatorInput, {
    values: {
      name: op.name,
      tradingName: op.tradingName,
      tpin: op.tpin,
      roadServicePermitNumber: op.roadServicePermitNumber,
      contactEmail: op.contactEmail,
      contactPhoneE164: op.contactPhoneE164,
      physicalAddress: op.physicalAddress,
      settings: {
        bookingOpenDaysAhead: op.settings.bookingOpenDaysAhead,
        onlineBookingCloseMinutes: op.settings.onlineBookingCloseMinutes,
        counterBookingCloseMinutes: op.settings.counterBookingCloseMinutes,
        supportPhoneE164: op.settings.supportPhoneE164,
      },
    },
  });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await update.mutateAsync(v);
      toast.success('Profile saved');
    } catch (err) {
      setError((err as ApiError).message);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Company details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={e.name?.message}>
            {(c) => <Input {...c} {...form.register('name')} />}
          </Field>
          <Field label="Trading name" error={e.tradingName?.message}>
            {(c) => <Input {...c} {...form.register('tradingName')} />}
          </Field>
          <Field label="TPIN" hint="10 digits" error={e.tpin?.message}>
            {(c) => <Input {...c} {...form.register('tpin')} />}
          </Field>
          <Field label="RTSA road service permit" error={e.roadServicePermitNumber?.message}>
            {(c) => <Input {...c} {...form.register('roadServicePermitNumber')} />}
          </Field>
          <Field label="Contact email" error={e.contactEmail?.message}>
            {(c) => <Input {...c} type="email" {...form.register('contactEmail')} />}
          </Field>
          <Field
            label="Contact phone"
            hint="E.164, e.g. +260971234567"
            error={e.contactPhoneE164?.message}
          >
            {(c) => <Input {...c} type="tel" {...form.register('contactPhoneE164')} />}
          </Field>
          <Field
            label="Physical address"
            className="sm:col-span-2"
            error={e.physicalAddress?.message}
          >
            {(c) => <Textarea {...c} {...form.register('physicalAddress')} />}
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Booking settings</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Open booking (days ahead)"
            error={e.settings?.bookingOpenDaysAhead?.message}
          >
            {(c) => (
              <Input
                {...c}
                type="number"
                {...form.register('settings.bookingOpenDaysAhead', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field
            label="Online sales close (min before departure)"
            error={e.settings?.onlineBookingCloseMinutes?.message}
          >
            {(c) => (
              <Input
                {...c}
                type="number"
                {...form.register('settings.onlineBookingCloseMinutes', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field
            label="Counter sales close (min before departure)"
            error={e.settings?.counterBookingCloseMinutes?.message}
          >
            {(c) => (
              <Input
                {...c}
                type="number"
                {...form.register('settings.counterBookingCloseMinutes', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Customer support phone" error={e.settings?.supportPhoneE164?.message}>
            {(c) => <Input {...c} type="tel" {...form.register('settings.supportPhoneE164')} />}
          </Field>
        </CardContent>
      </Card>
      <div>
        <Button type="submit" loading={update.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

export default function OperatorProfilePage() {
  const { operatorId, has } = useAuth();
  const q = useOperator(operatorId);
  const canEdit = has(Permission.OPERATOR_UPDATE);
  return (
    <>
      <PageHeader
        title="Operator profile"
        description="Your company's details as registered on the platform."
      />
      {q.isLoading ? <SkeletonBlock lines={6} /> : null}
      {q.error ? (
        <ErrorState
          message={q.error.message}
          correlationId={q.error.correlationId}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {q.data ? (
        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
              <span>
                Status: <StatusBadge status={q.data.status} />
              </span>
              <span>
                Slug: <strong>{q.data.slug}</strong>
              </span>
              <span>
                PACRA: <strong>{q.data.registrationNumber}</strong>
              </span>
              <span>
                Registered: <LusakaTime value={q.data.createdAt} />
              </span>
            </CardContent>
          </Card>
          {canEdit ? (
            <ProfileForm op={q.data} />
          ) : (
            <Alert tone="info">Only operator administrators can edit the profile.</Alert>
          )}
          <Alert tone="info" title="Logo">
            Logo upload is not available yet: it needs Storage rules and a signed upload flow that
            are not part of the current backend release.
          </Alert>
        </div>
      ) : null}
    </>
  );
}
