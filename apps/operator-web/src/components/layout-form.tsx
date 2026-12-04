'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCreateSeatLayout, useUpdateSeatLayout, type ApiError } from '@bus-it/api-client';
import type { SeatLayoutDoc } from '@bus-it/shared';
import { Alert, Button, Field, Input, toast } from '@bus-it/ui';
import { SeatLayoutEditor } from '@/components/seat-layout-editor';
import { createPreset, fromDoc, toDefinition, validate, type EditorGrid } from '@/lib/seat-layout';

/** Create (no `existing`) or edit a seat layout. Edits of in-use layouts create a new version server-side. */
export function LayoutForm({ existing }: { existing?: SeatLayoutDoc }) {
  const router = useRouter();
  const create = useCreateSeatLayout();
  const update = useUpdateSeatLayout();
  const [grid, setGrid] = useState<EditorGrid>(() =>
    existing ? fromDoc(existing) : createPreset('2x2', 11),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const problems = validate(grid);
  const busy = create.isPending || update.isPending;

  const save = async () => {
    setError(null);
    setNotice(null);
    try {
      const layout = toDefinition(grid);
      if (existing) {
        const out = await update.mutateAsync({ layoutId: existing.id, layout });
        if (out.createdNewVersion) {
          setNotice(
            'This layout is used by trips, so a new version was created. Buses still use the old version until you edit them and pick the new one.',
          );
          toast.success('New layout version created');
          return;
        }
        toast.success('Layout saved');
      } else {
        await create.mutateAsync({ layout });
        toast.success('Layout created');
      }
      router.push('/layouts');
    } catch (e) {
      setError((e as ApiError).message);
    }
  };

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="info">{notice}</Alert> : null}
      {existing?.inUse ? (
        <Alert tone="info">
          This layout is in use. Saving creates a new version; the original is never changed.
        </Alert>
      ) : null}
      <Field label="Layout name" required>
        {(c) => (
          <Input
            {...c}
            value={grid.name}
            onChange={(e) => setGrid({ ...grid, name: e.target.value })}
            maxLength={80}
            className="max-w-sm"
          />
        )}
      </Field>
      <SeatLayoutEditor grid={grid} onChange={setGrid} />
      <div className="flex gap-2">
        <Button onClick={() => void save()} loading={busy} disabled={problems.length > 0}>
          {existing ? 'Save layout' : 'Create layout'}
        </Button>
        <Button variant="outline" onClick={() => router.push('/layouts')}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
