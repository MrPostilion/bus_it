'use client';
import type { ReactNode } from 'react';
import { useAuth, type Permission } from '@bus-it/api-client';
import { Alert } from '@bus-it/ui';

/** Page-level permission gate (the server remains the enforcement point). */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { has } = useAuth();
  if (!has(permission)) {
    return (
      <Alert tone="warning" title="No access">
        Your role does not include access to this page.
      </Alert>
    );
  }
  return <>{children}</>;
}
