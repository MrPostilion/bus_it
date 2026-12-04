'use client';
import { Permission } from '@bus-it/api-client';
import { PageHeader } from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';
import { RouteForm } from '@/components/route-form';

export default function NewRoutePage() {
  return (
    <RequirePermission permission={Permission.ROUTE_MANAGE}>
      <PageHeader title="New route" />
      <RouteForm />
    </RequirePermission>
  );
}
