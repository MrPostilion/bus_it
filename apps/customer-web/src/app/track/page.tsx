'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bus } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  PageHeader,
} from '@bus-it/ui';
import { CustomerShell } from '@/components/customer-shell';

/**
 * Entry point for live tracking: paste the trip link or id from a ticket. The trip page itself
 * reads `tripLocations/{tripId}`, which is public while the trip is public.
 */
export default function TrackIndexPage() {
  const router = useRouter();
  const [value, setValue] = useState('');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    const fromUrl = trimmed.match(/\/track\/([^/?#]+)/)?.[1];
    router.push(`/track/${encodeURIComponent(fromUrl ?? trimmed)}`);
  };

  return (
    <CustomerShell>
      <main id="main" className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
        <PageHeader
          title="Track a bus"
          description="Paste the tracking link from your ticket, or the trip id."
        />
        <Card>
          <CardHeader>
            <CardTitle>Find a trip</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Trip link or id" className="flex-1">
                {(c) => (
                  <Input
                    {...c}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="https://…/track/trip_123 or trip_123"
                    autoComplete="off"
                  />
                )}
              </Field>
              <Button type="submit" disabled={!value.trim()}>
                <Bus className="h-4 w-4" aria-hidden="true" />
                Track
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </CustomerShell>
  );
}
