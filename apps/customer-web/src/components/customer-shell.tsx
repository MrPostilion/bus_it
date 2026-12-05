'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bus, Home, Package, Ticket, User } from 'lucide-react';
import { BottomNav, type BottomNavItem } from '@bus-it/ui';
import { SiteHeader } from './site-header';

const ITEMS: readonly BottomNavItem[] = [
  { href: '/', label: 'Home', icon: Home, exact: true },
  { href: '/bookings', label: 'My tickets', icon: Ticket },
  { href: '/track', label: 'Track bus', icon: Bus },
  { href: '/parcels/track', label: 'Parcels', icon: Package },
  { href: '/sign-in', label: 'Profile', icon: User },
];

/**
 * Customer page frame: navy header, page content, and the mobile tab bar. Pages render their own
 * `<main>` so each can choose its width and padding.
 */
export function CustomerShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <div className="flex-1">{children}</div>
      <BottomNav items={ITEMS} pathname={pathname} renderLink={(p) => <Link {...p} />} />
    </div>
  );
}
