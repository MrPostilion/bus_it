'use client';
import { Permission } from '@bus-it/api-client';
import { PageHeader } from '@bus-it/ui';
import { BusForm } from '@/components/bus-form';
import { RequirePermission } from '@/components/require-permission';

export default function NewBusPage() {
  return (
    <RequirePermission permission={Permission.FLEET_MANAGE}>
      <PageHeader title="Add bus" />
      <BusForm />
    </RequirePermission>
  );
}
