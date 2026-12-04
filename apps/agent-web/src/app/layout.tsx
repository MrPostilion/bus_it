import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { BRAND } from '@bus-it/shared';
import { ApiProviders } from '@bus-it/api-client';
import { Toaster } from '@bus-it/ui';
import '@bus-it/ui/styles.css';

const appName = process.env.NEXT_PUBLIC_APP_NAME || BRAND.name;

export const metadata: Metadata = {
  title: { default: `${appName} Agent portal`, template: `%s | ${appName} Agent portal` },
  description: `${appName} ticket counter and parcel agent portal`,
  icons: { icon: '/brand/icon-192.png', apple: '/brand/icon-192.png' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: BRAND.colours.navy };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ApiProviders>{children}</ApiProviders>
        <Toaster />
      </body>
    </html>
  );
}
