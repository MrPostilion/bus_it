'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth, usePhoneOtpSignIn } from '@bus-it/api-client';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  PageHeader,
  SkeletonBlock,
} from '@bus-it/ui';
import { SiteHeader } from '@/components/site-header';

function SignInContent() {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const otp = usePhoneOtpSignIn('recaptcha-container');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');

  const next = params.get('next');
  const destination = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  if (auth.status === 'loading') return <SkeletonBlock lines={4} label="Checking your session" />;

  if (auth.status === 'signedIn') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>You are signed in</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm">
            Signed in as{' '}
            <span className="font-medium tabular-nums">
              {auth.user?.phoneNumber ?? 'your account'}
            </span>
            .
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => router.replace(destination)}>Continue</Button>
            <Button variant="outline" onClick={() => void auth.signOut()}>
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in with your phone</CardTitle>
        <p className="text-sm text-muted-foreground">
          We send a one-time code by SMS. No password needed.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {otp.error ? <Alert tone="danger">{otp.error.message}</Alert> : null}

        {otp.step === 'code-sent' || otp.step === 'verifying' ? (
          <form
            className="flex flex-col gap-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void otp.confirm(code).then((user) => {
                if (user) router.replace(destination);
              });
            }}
          >
            <p className="text-sm">
              Code sent to <span className="font-medium tabular-nums">{otp.phone}</span>.
            </p>
            <Field label="6-digit code" required>
              {(c) => (
                <Input
                  {...c}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              )}
            </Field>
            <Button type="submit" loading={otp.step === 'verifying'} disabled={code.length !== 6}>
              Verify and continue
            </Button>
            <Button variant="link" size="sm" className="self-start" onClick={otp.reset}>
              Use a different number
            </Button>
          </form>
        ) : (
          <form
            className="flex flex-col gap-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void otp.send(phone);
            }}
          >
            <Field label="Mobile number" required hint="Zambian mobile, e.g. 0971234567">
              {(c) => (
                <Input
                  {...c}
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" loading={otp.step === 'sending'} disabled={phone.trim() === ''}>
              Send code
            </Button>
          </form>
        )}

        {/* Invisible reCAPTCHA host required by Firebase phone auth. */}
        <div id="recaptcha-container" />
        <p className="text-xs text-muted-foreground">
          By continuing you agree to receive a one-time SMS code. Standard rates apply.
        </p>
        <Button asChild variant="ghost" size="sm" className="self-start">
          <Link href="/">Back to search</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export default function SignInPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-md flex-col gap-4 px-4 py-6">
        <PageHeader title="Sign in" description="Needed to hold seats and confirm a booking." />
        <Suspense fallback={<SkeletonBlock lines={4} label="Loading sign-in" />}>
          <SignInContent />
        </Suspense>
      </main>
    </>
  );
}
