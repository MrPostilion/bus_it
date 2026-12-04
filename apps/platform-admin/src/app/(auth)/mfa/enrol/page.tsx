'use client';
import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { TotpSecret } from 'firebase/auth';
import {
  APP_NAME,
  authErrorMessage,
  finishTotpEnrolment,
  sendVerificationEmail,
  startTotpEnrolment,
  useAuth,
} from '@bus-it/api-client';
import { AuthFrame, GuardScreen, MfaEnrolPanel } from '@bus-it/ui';
import { AREA_LABEL } from '@/lib/config';

export default function MfaEnrolPage() {
  const auth = useAuth();
  const router = useRouter();
  const secret = useRef<TotpSecret | null>(null);

  useEffect(() => {
    if (auth.status === 'signedOut') router.replace('/sign-in');
    if (auth.status === 'signedIn' && auth.mfa.verified) router.replace('/');
  }, [auth.status, auth.mfa.verified, router]);

  const user = auth.user;
  const start = useCallback(async () => {
    if (!user) throw new Error('Not signed in');
    const s = await startTotpEnrolment(user);
    secret.current = s.secret;
    return { otpauthUrl: s.otpauthUrl, secretKey: s.secretKey };
  }, [user]);
  const finish = useCallback(
    async (code: string) => {
      if (!user || !secret.current) throw new Error('Enrolment has not started');
      await finishTotpEnrolment(user, secret.current, code);
    },
    [user],
  );

  const signOut = () => void auth.signOut().then(() => router.replace('/sign-in'));
  if (!user) return <GuardScreen kind="loading" areaLabel={AREA_LABEL} onSignOut={signOut} />;

  return (
    <AuthFrame appName={APP_NAME} areaLabel={AREA_LABEL}>
      <MfaEnrolPanel
        email={user.email}
        start={start}
        finish={finish}
        sendVerification={() => sendVerificationEmail(user)}
        // After enrolling, a fresh sign-in is needed so the token carries the second factor.
        onDone={() => void auth.signOut().then(() => router.replace('/sign-in?enrolled=1'))}
        onSignOut={signOut}
        errorMessage={authErrorMessage}
        isUnverifiedEmail={(e) => (e as { code?: string } | null)?.code === 'auth/unverified-email'}
      />
    </AuthFrame>
  );
}
