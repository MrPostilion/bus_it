import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { BRAND } from '@bus-it/shared';
import { ApiProviders } from '@bus-it/api-client';
import { Toaster } from '@bus-it/ui';
import '@bus-it/ui/styles.css';
import { ServiceWorkerRegistrar } from '@/components/service-worker';

const appName = process.env.NEXT_PUBLIC_APP_NAME || BRAND.name;

export const metadata: Metadata = {
  title: { default: `${appName} - book bus tickets`, template: `%s | ${appName}` },
  description: 'Search departures across Zambia, pick your seat and book in minutes.',
  applicationName: appName,
  manifest: '/manifest.webmanifest',
  icons: { icon: '/brand/icon-192.png', apple: '/brand/icon-192.png' },
  appleWebApp: { capable: true, title: appName, statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: BRAND.colours.navy,
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ApiProviders>{children}</ApiProviders>
        <Toaster />
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
