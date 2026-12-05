'use client';
import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Building2, Landmark, LayoutDashboard, MapPin, Navigation, ScrollText } from 'lucide-react';
import { APP_NAME, Permission, useAuth, useGuardDecision } from '@bus-it/api-client';
import { PLATFORM_ROLES } from '@bus-it/shared';
import { AppShell, GuardScreen, humanizeEnum, type NavItem } from '@bus-it/ui';
import { AREA_LABEL } from '@/lib/config';

export default function AppLayout({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const decision = useGuardDecision(PLATFORM_ROLES);
  const router = useRouter();
  const pathname = usePathname();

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

  // Only features backed by Week 1 callables/reads. Later-week sections are not listed yet.
  const nav: NavItem[] = [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard, exact: true },
    ...(auth.has(Permission.OPERATOR_READ)
      ? [{ href: '/operators', label: 'Operators', icon: Building2 }]
      : []),
    { href: '/cities', label: 'Cities', icon: MapPin },
    { href: '/stations', label: 'Stations', icon: Landmark },
    ...(auth.has(Permission.AUDIT_READ)
      ? [{ href: '/audit', label: 'Audit log', icon: ScrollText }]
      : []),
    ...(auth.has(Permission.TRACKING_READ_FLEET)
      ? [{ href: '/tracking', label: 'Live map', icon: Navigation }]
      : []),
  ];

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
        detail: profile ? humanizeEnum(profile.role) : '',
      }}
      onSignOut={signOut}
    >
      {children}
    </AppShell>
  );
}
