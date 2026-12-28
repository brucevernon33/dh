import { Button } from '@dh/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getMe } from '@/lib/api';
import { PRODUCT_NAME } from '@/lib/brand';
import { Brand } from './brand';
import { ThemeControl } from './theme-control';

async function signedIn(): Promise<boolean> {
  // A public page must open when the API does not respond.
  return getMe().then(Boolean, () => false);
}

export async function PublicHeader() {
  const active = await signedIn();
  return (
    <header className="shell flex items-center gap-1 py-4 sm:gap-2">
      <div className="mr-auto">
        <Brand />
      </div>
      <nav aria-label="Main" className="flex items-center gap-2">
        <Button asChild variant="quiet" className="hidden px-4 md:inline-flex">
          <Link href="/#path">How it works</Link>
        </Button>
        <Button asChild variant="quiet" className="hidden px-4 md:inline-flex">
          <Link href="/#consent">Consent</Link>
        </Button>
        <Button asChild variant="quiet" className="hidden px-4 md:inline-flex">
          <Link href="/prices">Prices</Link>
        </Button>
        {active ? (
          <Button asChild variant="glass" className="px-5">
            <Link href="/home">Open my home</Link>
          </Button>
        ) : (
          <>
            <Button asChild variant="glass" className="px-5">
              <Link href="/sign-in">Sign in</Link>
            </Button>
            <Button asChild className="hidden sm:inline-flex">
              <Link href="/sign-up">Create account</Link>
            </Button>
          </>
        )}
      </nav>
      <div className="-mr-2.5">
        <ThemeControl />
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="shell mt-auto pt-16 pb-8">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-line border-t pt-5 text-[0.9375rem] text-muted">
        <span className="mr-auto w-full py-2 sm:w-auto">
          {PRODUCT_NAME} is a temporary product name.
        </span>
        {[
          ['/prices', 'Prices'],
          ['/rules', 'Rules'],
          ['/terms', 'Terms'],
          ['/privacy', 'Privacy'],
        ].map(([href, label]) => (
          <Link
            key={href}
            href={href as string}
            className="inline-flex min-h-11 min-w-11 items-center text-link"
          >
            {label}
          </Link>
        ))}
      </div>
    </footer>
  );
}

export function PublicPage({ children, calm = false }: { children: ReactNode; calm?: boolean }) {
  return (
    <div
      className={`flex min-h-dvh flex-col ${calm ? 'atmosphere-calm' : 'atmosphere atmosphere-long'} overflow-x-clip`}
    >
      <PublicHeader />
      <main id="main" tabIndex={-1} className="outline-none">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
