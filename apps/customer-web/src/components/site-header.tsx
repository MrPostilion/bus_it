'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Search, Ticket } from 'lucide-react';
import { APP_NAME, useAuth } from '@bus-it/api-client';
import { Button, Logo, cn } from '@bus-it/ui';

const LINKS = [
  { href: '/', label: 'Search', icon: Search, exact: true },
  { href: '/bookings', label: 'My booking', icon: Ticket, exact: false },
] as const;

/** Customer header: logo on its black tile, navy bar, white text (WCAG AA on navy). */
export function SiteHeader() {
  const pathname = usePathname();
  const auth = useAuth();
  return (
    <header className="bg-brand-dark text-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 rounded-md">
          <Logo appName={APP_NAME} height={36} />
          <span className="text-sm font-semibold text-white">{APP_NAME}</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          {LINKS.map((l) => {
            const active = l.exact ? pathname === l.href : pathname.startsWith(l.href);
            const Icon = l.icon;
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-white hover:bg-navy-800',
                  active && 'bg-navy-800 ring-1 ring-white/40',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {l.label}
              </Link>
            );
          })}
          {auth.status === 'signedIn' ? (
            <Button
              size="sm"
              variant="outline"
              className="border-white/50 bg-transparent text-white hover:bg-navy-800"
              onClick={() => void auth.signOut()}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </Button>
          ) : (
            <Button asChild size="sm" variant="accent">
              <Link href="/sign-in">Sign in</Link>
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}
