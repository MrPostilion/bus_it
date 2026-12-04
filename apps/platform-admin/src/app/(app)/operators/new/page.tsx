'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Permission,
  newIdempotencyKey,
  useCreateOperator,
  type ApiError,
} from '@bus-it/api-client';
import { createOperatorInput, type CreateOperatorOutput } from '@bus-it/shared';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  Input,
  PageHeader,
  Textarea,
  toast,
  useZodForm,
} from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function RegisterOperatorForm() {
  const router = useRouter();
  const [idempotencyKey, setKey] = useState(newIdempotencyKey);
  const [result, setResult] = useState<CreateOperatorOutput | null>(null);
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const mutation = useCreateOperator();
  const form = useZodForm(createOperatorInput, {
    defaultValues: {
      name: '',
      slug: '',
      registrationNumber: '',
      contactEmail: '',
      contactPhoneE164: '+260',
      physicalAddress: '',
      initialAdmin: { email: '', displayName: '' },
      activateImmediately: false,
      idempotencyKey,
    },
  });
  const { register, formState, setValue, getValues, setError } = form;
  const errors = formState.errors;

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const out = await mutation.mutateAsync({ ...values, idempotencyKey });
      setKey(newIdempotencyKey());
      setResult(out);
      toast.success('Operator registered');
    } catch (e) {
      const err = e as ApiError;
      setServerError(err);
      for (const [path, msgs] of Object.entries(err.fields)) {
        setError(path as never, { message: msgs[0] ?? 'Invalid' });
      }
    }
  });

  if (result) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Operator registered</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm">
            Status: <strong>{result.status}</strong>. The initial administrator receives a
            password-setup link and must enrol two-step verification at first sign-in.
          </p>
          {result.passwordSetupLink ? (
            <Alert tone="info" title="Password setup link (share securely, shown once)">
              <code className="select-all break-all text-xs">{result.passwordSetupLink}</code>
            </Alert>
          ) : null}
          <div className="flex gap-2">
            <Button onClick={() => router.push(`/operators/${result.id}`)}>View operator</Button>
            <Button variant="outline" onClick={() => router.push('/operators')}>
              Back to list
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex max-w-3xl flex-col gap-6">
      {serverError ? (
        <Alert tone="danger" title="Could not register operator">
          {serverError.message}
          {serverError.correlationId ? ` (ref ${serverError.correlationId})` : ''}
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Company</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Registered name" required error={errors.name?.message}>
            {(c) => (
              <Input
                {...c}
                {...register('name', {
                  onChange: (e) => {
                    if (!formState.dirtyFields.slug) {
                      setValue('slug', slugify(e.target.value), { shouldValidate: false });
                    }
                  },
                })}
              />
            )}
          </Field>
          <Field label="Trading name" error={errors.tradingName?.message}>
            {(c) => <Input {...c} {...register('tradingName')} />}
          </Field>
          <Field
            label="Slug"
            required
            hint="Lowercase letters, digits and dashes. Unique."
            error={errors.slug?.message}
          >
            {(c) => <Input {...c} {...register('slug')} />}
          </Field>
          <Field
            label="PACRA registration number"
            required
            error={errors.registrationNumber?.message}
          >
            {(c) => <Input {...c} {...register('registrationNumber')} />}
          </Field>
          <Field label="TPIN" hint="10 digits" error={errors.tpin?.message}>
            {(c) => <Input {...c} inputMode="numeric" {...register('tpin')} />}
          </Field>
          <Field label="RTSA road service permit" error={errors.roadServicePermitNumber?.message}>
            {(c) => <Input {...c} {...register('roadServicePermitNumber')} />}
          </Field>
          <Field label="Contact email" required error={errors.contactEmail?.message}>
            {(c) => <Input {...c} type="email" {...register('contactEmail')} />}
          </Field>
          <Field
            label="Contact phone"
            required
            hint="E.164, e.g. +260971234567"
            error={errors.contactPhoneE164?.message}
          >
            {(c) => <Input {...c} type="tel" {...register('contactPhoneE164')} />}
          </Field>
          <Field
            label="Physical address"
            required
            className="sm:col-span-2"
            error={errors.physicalAddress?.message}
          >
            {(c) => <Textarea {...c} {...register('physicalAddress')} />}
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Initial administrator</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={errors.initialAdmin?.displayName?.message}>
            {(c) => <Input {...c} {...register('initialAdmin.displayName')} />}
          </Field>
          <Field label="Email" required error={errors.initialAdmin?.email?.message}>
            {(c) => <Input {...c} type="email" {...register('initialAdmin.email')} />}
          </Field>
          <Field label="Phone" error={errors.initialAdmin?.phoneE164?.message}>
            {(c) => <Input {...c} type="tel" {...register('initialAdmin.phoneE164')} />}
          </Field>
          <div className="flex items-end">
            <Checkbox
              label="Activate immediately (skip approval)"
              {...register('activateImmediately')}
              defaultChecked={getValues('activateImmediately')}
            />
          </div>
        </CardContent>
      </Card>
      <div className="flex gap-2">
        <Button type="submit" loading={formState.isSubmitting || mutation.isPending}>
          Register operator
        </Button>
        <Button variant="outline" onClick={() => router.push('/operators')}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function NewOperatorPage() {
  return (
    <RequirePermission permission={Permission.OPERATOR_CREATE}>
      <PageHeader
        title="Register operator"
        description="Onboard a bus company and its first administrator."
      />
      <RegisterOperatorForm />
    </RequirePermission>
  );
}
