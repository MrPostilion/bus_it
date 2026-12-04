'use client';
import * as React from 'react';
import { BRAND } from '@bus-it/shared';
import { LogOut, Menu, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from './button';
import { Logo } from './logo';

export interface NavItem {
  href: string;
  label: string;
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
  /** Highlight when pathname starts with this prefix (defaults to href). */
  matchPrefix?: string;
  exact?: boolean;
}

export type LinkRenderer = (props: {
  href: string;
  className?: string;
  children: React.ReactNode;
  'aria-current'?: 'page' | undefined;
}) => React.ReactElement;

export interface AppShellProps {
  appName?: string;
  /** Short product area label next to the logo, e.g. "Platform admin". */
  areaLabel: string;
  nav: readonly NavItem[];
  pathname: string;
  /** Pass `(p) => <Link {...p} />` from next/link. */
  renderLink: LinkRenderer;
  user: { name: string; detail?: string };
  onSignOut: () => void;
  logoSrc?: string;
  banner?: React.ReactNode;
  children: React.ReactNode;
}

function isActive(item: NavItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  const prefix = item.matchPrefix ?? item.href;
  return pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

/** Sidebar + header shell. Navy sidebar with white text; the logo always sits on a black tile. */
export function AppShell({
  appName = BRAND.name,
  areaLabel,
  nav,
  pathname,
  renderLink,
  user,
  onSignOut,
  logoSrc,
  banner,
  children,
}: AppShellProps) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setOpen(false), [pathname]);
  const logoProps = logoSrc ? { src: logoSrc } : {};

  const sidebar = (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 p-3">
      {nav.map((item) => {
        const active = isActive(item, pathname);
        const Icon = item.icon;
        return (
          <React.Fragment key={item.href}>
            {renderLink({
              href: item.href,
              'aria-current': active ? 'page' : undefined,
              className: cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-white hover:bg-navy-600 focus-visible:ring-offset-navy-800',
                active && 'bg-navy-600 ring-1 ring-white/40',
              ),
              children: (
                <>
                  {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
                  {item.label}
                </>
              ),
            })}
          </React.Fragment>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-navy-50">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-navy-900"
      >
        Skip to content
      </a>
      <aside className="hidden w-64 shrink-0 flex-col bg-navy-800 md:flex">
        <div className="flex flex-col gap-2 border-b border-white/20 p-4">
          <Logo {...logoProps} appName={appName} height={44} className="self-start" />
          <span className="text-xs font-semibold uppercase tracking-wide text-leaf-300">
            {areaLabel}
          </span>
        </div>
        {sidebar}
      </aside>

      {open ? (
        <div
          className="fixed inset-0 z-40 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
          />
          <aside className="relative flex h-full w-64 flex-col bg-navy-800">
            <div className="flex items-center justify-between border-b border-white/20 p-4">
              <Logo {...logoProps} appName={appName} height={36} />
              <button
                type="button"
                className="rounded-md p-1 text-white hover:bg-navy-600"
                aria-label="Close navigation"
                onClick={() => setOpen(false)}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {sidebar}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 bg-brand-dark px-4 py-2 text-white">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="rounded-md p-2 text-white hover:bg-navy-800 md:hidden"
              aria-label="Open navigation"
              onClick={() => setOpen(true)}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <Logo {...logoProps} appName={appName} height={36} />
            <span className="hidden text-sm font-semibold text-white sm:inline">
              {appName} <span className="font-normal text-leaf-400">| {areaLabel}</span>
            </span>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden text-right text-sm leading-tight sm:block">
              <p className="font-medium text-white">{user.name}</p>
              {user.detail ? <p className="text-xs text-navy-100">{user.detail}</p> : null}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={onSignOut}
              className="border-white/50 bg-transparent text-white hover:bg-navy-800"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </Button>
          </div>
        </header>
        {banner}
        <main id="main" tabIndex={-1} className="flex-1 p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
