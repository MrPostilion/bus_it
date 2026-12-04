'use client';
import { Permission } from '@bus-it/api-client';
import { PageHeader } from '@bus-it/ui';
import { TripForm } from '@/components/trip-form';
import { RequirePermission } from '@/components/require-permission';

export default function NewTripPage() {
  return (
    <RequirePermission permission={Permission.TRIP_MANAGE}>
      <PageHeader
        title="New trip"
        description="Schedule one departure. Times are entered in Africa/Lusaka (CAT)."
      />
      <TripForm />
    </RequirePermission>
  );
}
