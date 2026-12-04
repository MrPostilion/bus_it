'use client';
import { useParams } from 'next/navigation';
import { Permission, useRoute } from '@bus-it/api-client';
import { ErrorState, PageHeader, SkeletonBlock } from '@bus-it/ui';
import { RequirePermission } from '@/components/require-permission';
import { RouteForm } from '@/components/route-form';

export default function EditRoutePage() {
  const { id } = useParams<{ id: string }>();
  const q = useRoute(id);
  return (
    <RequirePermission permission={Permission.ROUTE_MANAGE}>
      <PageHeader title={q.data ? `Edit route ${q.data.code}` : 'Edit route'} />
      {q.isLoading ? <SkeletonBlock lines={8} /> : null}
      {q.error ? <ErrorState message={q.error.message} onRetry={() => void q.refetch()} /> : null}
      {q.data === null ? (
        <ErrorState
          title="Route not found"
          message="It may belong to another operator or was removed."
        />
      ) : null}
      {q.data ? <RouteForm key={q.data.id} existing={q.data} /> : null}
    </RequirePermission>
  );
}
