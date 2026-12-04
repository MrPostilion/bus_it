'use client';
import { Suspense, useCallback, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { MultiFactorResolver } from 'firebase/auth';
import { APP_NAME, authErrorMessage, useAuth } from '@bus-it/api-client';
import { Alert, AuthFrame, SignInPanel } from '@bus-it/ui';
import { AREA_LABEL } from '@/lib/config';

function SignInContent() {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const resolver = useRef<MultiFactorResolver | null>(null);

  const next = params.get('next');
  const destination = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  const onSignIn = useCallback(
    async (email: string, password: string) => {
      const result = await auth.signIn(email, password);
      if (result.kind === 'mfa-challenge') {
        resolver.current = result.resolver;
        return 'mfa-challenge' as const;
      }
      return 'signed-in' as const;
    },
    [auth],
  );
  const onMfaSubmit = useCallback(
    async (code: string) => {
      if (!resolver.current) throw new Error('No verification in progress');
      await auth.completeMfaSignIn(resolver.current, code);
    },
    [auth],
  );

  return (
    <AuthFrame appName={APP_NAME} areaLabel={AREA_LABEL}>
      <SignInPanel
        description="Operator administrators and managers. Two-step verification is required."
        onSignIn={onSignIn}
        onMfaSubmit={onMfaSubmit}
        onSuccess={() => router.replace(destination)}
        errorMessage={authErrorMessage}
        notice={
          auth.configError ? (
            <Alert tone="warning" title="Configuration needed">
              {auth.configError}
            </Alert>
          ) : null
        }
      />
    </AuthFrame>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignInContent />
    </Suspense>
  );
}
