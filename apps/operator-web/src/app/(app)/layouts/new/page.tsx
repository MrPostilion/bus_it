'use client';
import { Permission } from '@bus-it/api-client';
import { PageHeader } from '@bus-it/ui';
import { LayoutForm } from '@/components/layout-form';
import { RequirePermission } from '@/components/require-permission';

export default function NewLayoutPage() {
  return (
    <RequirePermission permission={Permission.FLEET_MANAGE}>
      <PageHeader
        title="New seat layout"
        description="Paint seats, aisles, the driver position, doors and emergency exits."
      />
      <LayoutForm />
    </RequirePermission>
  );
}
