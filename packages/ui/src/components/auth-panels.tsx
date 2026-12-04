'use client';
import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { z } from 'zod';
import { BRAND } from '@bus-it/shared';
import { Button } from './button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './card';
import { Field, useZodForm } from './form';
import { Input } from './form-controls';
import { Logo } from './logo';
import { Alert } from './states';
import { Skeleton } from './skeleton';

/** Full-page frame for sign-in, enrolment and guard messages. Logo sits on its black tile. */
export function AuthFrame({
  appName = BRAND.name,
  areaLabel,
  logoSrc,
  children,
}: {
  appName?: string;
  areaLabel: string;
  logoSrc?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-navy-50 p-4">
      <div className="flex flex-col items-center gap-2">
        <Logo {...(logoSrc ? { src: logoSrc } : {})} appName={appName} height={72} />
        <p className="text-sm font-semibold text-navy-800">
          {appName} <span className="font-normal text-muted-foreground">| {areaLabel}</span>
        </p>
      </div>
      <main className="w-full max-w-md">{children}</main>
    </div>
  );
}

const credentialsSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
const codeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
});

export interface SignInPanelProps {
  title?: string;
  description?: string;
  /** Resolve with 'mfa-challenge' when a TOTP code is needed next. Throw on failure. */
  onSignIn: (email: string, password: string) => Promise<'signed-in' | 'mfa-challenge'>;
  onMfaSubmit: (code: string) => Promise<void>;
  /** Called after sign-in (and any MFA challenge) succeeds. */
  onSuccess: () => void;
  errorMessage: (error: unknown) => string;
  notice?: React.ReactNode;
}

export function SignInPanel({
  title = 'Sign in',
  description,
  onSignIn,
  onMfaSubmit,
  onSuccess,
  errorMessage,
  notice,
}: SignInPanelProps) {
  const [step, setStep] = React.useState<'credentials' | 'mfa'>('credentials');
  const [error, setError] = React.useState<string | null>(null);
  const credentials = useZodForm(credentialsSchema, { defaultValues: { email: '', password: '' } });
  const code = useZodForm(codeSchema, { defaultValues: { code: '' } });

  const submitCredentials = credentials.handleSubmit(async (v) => {
    setError(null);
    try {
      const result = await onSignIn(v.email, v.password);
      if (result === 'mfa-challenge') setStep('mfa');
      else onSuccess();
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  const submitCode = code.handleSubmit(async (v) => {
    setError(null);
    try {
      await onMfaSubmit(v.code);
      onSuccess();
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <Card>
      <CardHeader>
        <h1 className="text-xl font-bold text-navy-900">
          {step === 'credentials' ? title : 'Two-step verification'}
        </h1>
        <CardDescription>
          {step === 'credentials'
            ? (description ?? 'Use your staff email and password.')
            : 'Enter the 6-digit code from your authenticator app.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice}
        {error ? (
          <Alert tone="danger" title="Could not sign in">
            {error}
          </Alert>
        ) : null}
        {step === 'credentials' ? (
          <form onSubmit={submitCredentials} className="flex flex-col gap-4" noValidate>
            <Field label="Email" required error={credentials.formState.errors.email?.message}>
              {(c) => (
                <Input
                  {...c}
                  type="email"
                  autoComplete="username"
                  {...credentials.register('email')}
                />
              )}
            </Field>
            <Field label="Password" required error={credentials.formState.errors.password?.message}>
              {(c) => (
                <Input
                  {...c}
                  type="password"
                  autoComplete="current-password"
                  {...credentials.register('password')}
                />
              )}
            </Field>
            <Button type="submit" loading={credentials.formState.isSubmitting}>
              Sign in
            </Button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
            <Field label="Authenticator code" required error={code.formState.errors.code?.message}>
              {(c) => (
                <Input
                  {...c}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  {...code.register('code')}
                />
              )}
            </Field>
            <Button type="submit" loading={code.formState.isSubmitting}>
              Verify and continue
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export interface MfaEnrolPanelProps {
  email: string | null;
  /** Starts enrolment: returns the otpauth URL and manual key. May throw (e.g. unverified email). */
  start: () => Promise<{ otpauthUrl: string; secretKey: string }>;
  finish: (code: string) => Promise<void>;
  sendVerification: () => Promise<void>;
  /** Called after enrolment succeeds. */
  onDone: () => void;
  onSignOut: () => void;
  errorMessage: (error: unknown) => string;
  /** True when the error from start() means the email address is not verified. */
  isUnverifiedEmail: (error: unknown) => boolean;
}

/** TOTP enrolment: QR + manual key + confirm code. Required before platform/admin roles can use the app. */
export function MfaEnrolPanel({
  email,
  start,
  finish,
  sendVerification,
  onDone,
  onSignOut,
  errorMessage,
  isUnverifiedEmail,
}: MfaEnrolPanelProps) {
  const [setup, setSetup] = React.useState<{ otpauthUrl: string; secretKey: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [unverified, setUnverified] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const code = useZodForm(codeSchema, { defaultValues: { code: '' } });

  const begin = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setUnverified(false);
    try {
      setSetup(await start());
    } catch (e) {
      if (isUnverifiedEmail(e)) setUnverified(true);
      else setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [start, errorMessage, isUnverifiedEmail]);

  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void begin();
  }, [begin]);

  const submit = code.handleSubmit(async (v) => {
    setError(null);
    try {
      await finish(v.code);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <span className="text-xl font-bold">Set up two-step verification</span>
        </CardTitle>
        <CardDescription>
          Your role requires an authenticator app (TOTP){email ? ` for ${email}` : ''}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {loading ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-2">
            <span className="sr-only">Preparing setup…</span>
            <Skeleton className="h-40 w-40" />
          </div>
        ) : null}
        {unverified ? (
          <Alert tone="warning" title="Verify your email first">
            <p>
              Two-step verification can only be added to an account with a verified email address.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void sendVerification().then(
                    () => setSent(true),
                    (e) => setError(errorMessage(e)),
                  );
                }}
              >
                Send verification email
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void begin()}>
                I have verified, continue
              </Button>
            </div>
            {sent ? <p className="mt-1">Verification email sent. Check your inbox.</p> : null}
          </Alert>
        ) : null}
        {setup ? (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Open an authenticator app (Google Authenticator, Authy, Microsoft Authenticator).
              </li>
              <li>Scan this QR code, or enter the key manually.</li>
              <li>Enter the 6-digit code it shows.</li>
            </ol>
            <div className="flex flex-col items-center gap-2">
              <div className="rounded-md border border-border bg-white p-3">
                <QRCodeSVG
                  value={setup.otpauthUrl}
                  size={176}
                  title="Authenticator setup QR code"
                />
              </div>
              <p className="text-xs text-muted-foreground">Manual key</p>
              <code className="select-all break-all rounded bg-muted px-2 py-1 text-sm">
                {setup.secretKey}
              </code>
            </div>
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
              <Field
                label="Authenticator code"
                required
                error={code.formState.errors.code?.message}
              >
                {(c) => (
                  <Input
                    {...c}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    {...code.register('code')}
                  />
                )}
              </Field>
              <Button type="submit" loading={code.formState.isSubmitting}>
                Confirm and finish
              </Button>
            </form>
          </>
        ) : null}
        <Button variant="link" size="sm" onClick={onSignOut} className="self-start">
          Sign out
        </Button>
      </CardContent>
    </Card>
  );
}

export type GuardScreenKind =
  'loading' | 'forbidden' | 'inactive' | 'profile-error' | 'redirecting';

/** What to show while the route guard decides, or when access is denied. */
export function GuardScreen({
  kind,
  onSignOut,
  areaLabel,
  detail,
}: {
  kind: GuardScreenKind;
  onSignOut: () => void;
  areaLabel: string;
  detail?: string;
}) {
  if (kind === 'loading' || kind === 'redirecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen items-center justify-center bg-navy-50"
      >
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-12 w-48" />
      </div>
    );
  }
  const copy = {
    forbidden: {
      title: 'No access',
      body: `Your account does not have access to the ${areaLabel}.`,
    },
    inactive: {
      title: 'Account not active',
      body: 'Your account is not active. Contact your administrator.',
    },
    'profile-error': {
      title: 'Could not load your profile',
      body: detail ?? 'Please try again, or sign out and sign in again.',
    },
  }[kind];
  return (
    <AuthFrame areaLabel={areaLabel}>
      <Card>
        <CardHeader>
          <CardTitle>{copy.title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm">{copy.body}</p>
          <Button onClick={onSignOut}>Sign out</Button>
        </CardContent>
      </Card>
    </AuthFrame>
  );
}
