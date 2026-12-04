'use client';
import { useParams } from 'next/navigation';
import { Permission, useSeatLayout } from '@bus-it/api-client';
import { ErrorState, PageHeader, SkeletonBlock } from '@bus-it/ui';
import { LayoutForm } from '@/components/layout-form';
import { RequirePermission } from '@/components/require-permission';

export default function EditLayoutPage() {
  const { id } = useParams<{ id: string }>();
  const q = useSeatLayout(id);
  return (
    <RequirePermission permission={Permission.FLEET_MANAGE}>
      <PageHeader title="Edit seat layout" />
      {q.isLoading ? <SkeletonBlock lines={6} /> : null}
      {q.error ? <ErrorState message={q.error.message} onRetry={() => void q.refetch()} /> : null}
      {q.data === null ? (
        <ErrorState
          title="Layout not found"
          message="It may belong to another operator or was removed."
        />
      ) : null}
      {q.data ? <LayoutForm key={q.data.id} existing={q.data} /> : null}
    </RequirePermission>
  );
}
