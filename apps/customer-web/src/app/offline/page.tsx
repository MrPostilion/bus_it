import type { Metadata } from 'next';
import Link from 'next/link';
import { BRAND } from '@bus-it/shared';
import { Button, Card, CardContent, Logo } from '@bus-it/ui';

export const metadata: Metadata = { title: 'Offline' };

/** Served by the service worker when a navigation fails with no connection. */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 py-8">
      <Logo appName={BRAND.name} height={64} />
      <Card>
        <CardContent className="flex flex-col items-center gap-3 text-center">
          <h1 className="text-xl font-bold text-navy-900">You are offline</h1>
          <p className="text-sm text-muted-foreground">
            Search and booking need a connection. Your saved booking reference still works once you
            are back online.
          </p>
          <Button asChild>
            <Link href="/">Try again</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
