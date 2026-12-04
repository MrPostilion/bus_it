'use client';
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './auth';
import { getAppCheckStatus, getFirebase, type AppCheckStatus } from './firebase';
import { ApiError } from './errors';

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: (count, error) => {
          const code = error instanceof ApiError ? error.code : 'UNKNOWN';
          const noRetry = [
            'PERMISSION_DENIED',
            'UNAUTHENTICATED',
            'NOT_FOUND',
            'VALIDATION_FAILED',
          ];
          return !noRetry.includes(code) && count < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

/**
 * App Check hook. Initialises Firebase on the client, which in turn starts App Check
 * (reCAPTCHA Enterprise) when NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY is set and the
 * emulators are not in use. Returns the current status.
 */
export function useAppCheck(): AppCheckStatus {
  const [status, setStatus] = React.useState<AppCheckStatus>('disabled');
  React.useEffect(() => {
    getFirebase();
    // App Check initialises asynchronously; sample the status shortly after start-up.
    const t = setTimeout(() => setStatus(getAppCheckStatus()), 1500);
    return () => clearTimeout(t);
  }, []);
  return status;
}

/** QueryClient + auth in one provider. Mount once in the root layout (client component). */
export function ApiProviders({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(makeQueryClient);
  useAppCheck();
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
