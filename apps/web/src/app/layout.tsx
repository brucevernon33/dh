import type { Metadata, Viewport } from 'next';
import { Outfit } from 'next/font/google';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import { PRODUCT_NAME } from '@/lib/brand';
import { readTheme, THEME_COOKIE } from '@/lib/theme';
import './globals.css';

const outfit = Outfit({
  subsets: ['latin', 'latin-ext'],
  weight: 'variable',
  variable: '--font-outfit',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: `%s · ${PRODUCT_NAME}` },
  description:
    'A referral engine for businesses. Connect a need with the person, company or AI agent that can fill it, and earn the reward.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7eefb' },
    { media: '(prefers-color-scheme: dark)', color: '#1d0815' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      className={outfit.variable}
      data-theme={theme === 'system' ? undefined : theme}
      suppressHydrationWarning
    >
      <body>
        <a
          href="#main"
          className="-translate-y-24 fixed top-3 left-3 z-[70] rounded-full bg-action px-5 py-2.5 text-action-ink focus:translate-y-0"
        >
          Skip to content
        </a>
        <Providers theme={theme}>{children}</Providers>
      </body>
    </html>
  );
}
