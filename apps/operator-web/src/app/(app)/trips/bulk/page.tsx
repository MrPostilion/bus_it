'use client';
import { Permission } from '@bus-it/api-client';
import { PageHeader } from '@bus-it/ui';
import { BulkTripForm } from '@/components/bulk-trip-form';
import { RequirePermission } from '@/components/require-permission';

export default function BulkTripsPage() {
  return (
    <RequirePermission permission={Permission.TRIP_MANAGE}>
      <PageHeader
        title="Bulk create trips"
        description="Schedule the same departure time across up to 31 dates. Conflicts are reported per date."
      />
      <BulkTripForm />
    </RequirePermission>
  );
}
