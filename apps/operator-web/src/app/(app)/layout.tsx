'use client';
import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Armchair,
  Building,
  Bus,
  CalendarClock,
  LayoutDashboard,
  Map as MapIcon,
  MapPin,
  Navigation,
  Users,
  Wallet,
} from 'lucide-react';
import { APP_NAME, Permission, useAuth, useGuardDecision, useOperator } from '@bus-it/api-client';
import { Role } from '@bus-it/shared';
import { Alert, AppShell, GuardScreen, humanizeEnum, type NavItem } from '@bus-it/ui';
import { AREA_LABEL } from '@/lib/config';

const ALLOWED_ROLES = [Role.OPERATOR_ADMIN, Role.OPERATOR_MANAGER] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const decision = useGuardDecision(ALLOWED_ROLES);
  const router = useRouter();
  const pathname = usePathname();
  const operator = useOperator(decision === 'ok' ? auth.operatorId : null);

  useEffect(() => {
    if (decision === 'signed-out') router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
    if (decision === 'mfa-enrol') router.replace('/mfa/enrol');
  }, [decision, pathname, router]);

  const signOut = () => void auth.signOut().then(() => router.replace('/sign-in'));

  if (decision !== 'ok') {
    const kind =
      decision === 'forbidden' || decision === 'inactive' || decision === 'profile-error'
        ? decision
        : decision === 'loading'
          ? 'loading'
          : 'redirecting';
    return (
      <GuardScreen
        kind={kind}
        areaLabel={AREA_LABEL}
        onSignOut={signOut}
        {...(auth.profileError ? { detail: auth.profileError.message } : {})}
      />
    );
  }

  // Only features backed by Week 1 and Week 2 callables.
  const nav: NavItem[] = [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard, exact: true },
    { href: '/operator', label: 'Operator profile', icon: Building },
    ...(auth.has(Permission.EMPLOYEE_READ)
      ? [{ href: '/employees', label: 'Employees', icon: Users }]
      : []),
    { href: '/stations', label: 'Stations', icon: MapPin },
    { href: '/fleet', label: 'Fleet', icon: Bus, matchPrefix: '/fleet' },
    { href: '/layouts', label: 'Seat layouts', icon: Armchair },
    { href: '/routes', label: 'Routes', icon: MapIcon },
    ...(auth.has(Permission.TRIP_READ)
      ? [{ href: '/trips', label: 'Trips', icon: CalendarClock, matchPrefix: '/trips' }]
      : []),
    ...(auth.has(Permission.CASHIER_SHIFT_RECONCILE)
      ? [{ href: '/shifts', label: 'Cashier shifts', icon: Wallet }]
      : []),
    ...(auth.has(Permission.TRACKING_READ_FLEET)
      ? [{ href: '/tracking', label: 'Live map', icon: Navigation }]
      : []),
  ];

  const op = operator.data;
  const banner =
    op && op.status !== 'ACTIVE' ? (
      <div className="px-4 pt-4 md:px-8">
        <Alert tone="warning" title={`${op.name} is ${humanizeEnum(op.status).toLowerCase()}`}>
          Some actions are unavailable until the platform activates your account.
        </Alert>
      </div>
    ) : null;

  const profile = auth.profile;
  return (
    <AppShell
      appName={APP_NAME}
      areaLabel={AREA_LABEL}
      nav={nav}
      pathname={pathname}
      renderLink={(p) => <Link {...p} />}
      user={{
        name: profile?.displayName || auth.user?.email || 'Signed in',
        detail: [profile?.operatorName, profile ? humanizeEnum(profile.role) : '']
          .filter(Boolean)
          .join(' | '),
      }}
      onSignOut={signOut}
      banner={banner}
    >
      {children}
    </AppShell>
  );
}
