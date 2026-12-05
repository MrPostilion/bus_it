'use client';
import * as React from 'react';
import { cn } from '../lib/cn';

export interface BottomNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
  exact?: boolean;
}

export type BottomNavLinkRenderer = (props: {
  href: string;
  className?: string;
  children: React.ReactNode;
  'aria-current'?: 'page' | undefined;
}) => React.ReactElement;

export interface BottomNavProps {
  items: readonly BottomNavItem[];
  pathname: string;
  renderLink: BottomNavLinkRenderer;
  className?: string;
}

/**
 * Mobile tab bar for the customer app. Hidden from `md` up, where the header nav takes over.
 * The active tab is marked with `aria-current` and a ring, not colour alone.
 */
export function BottomNav({ items, pathname, renderLink, className }: BottomNavProps) {
  return (
    <nav
      aria-label="Sections"
      className={cn(
        'sticky bottom-0 z-30 border-t border-border bg-white/95 backdrop-blur md:hidden',
        className,
      )}
    >
      <ul className="mx-auto flex max-w-5xl">
        {items.map((item) => {
          const active = item.exact
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <li key={item.href} className="flex-1">
              {renderLink({
                href: item.href,
                'aria-current': active ? 'page' : undefined,
                className: cn(
                  'flex flex-col items-center gap-1 px-2 py-2 text-[11px] font-medium text-navy-600',
                  active && 'text-leaf-800',
                ),
                children: (
                  <>
                    <span
                      className={cn(
                        'inline-flex h-8 w-8 items-center justify-center rounded-full',
                        active && 'bg-leaf-100 ring-1 ring-leaf-700',
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    {item.label}
                  </>
                ),
              })}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
