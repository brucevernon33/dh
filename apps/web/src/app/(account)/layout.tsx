import type { ReactNode } from 'react';
import { AccountMenu } from '@/components/account-menu';
import { Brand } from '@/components/brand';
import { NavLink } from '@/components/nav-link';
import { ThemeControl } from '@/components/theme-control';
import { has } from '@/lib/access';
import { requireMe } from '@/lib/api';
import { imageAddress } from '@/lib/text';

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const me = await requireMe();
  return (
    <div className="atmosphere flex min-h-dvh flex-col overflow-x-clip pb-20">
      <header className="shell print:hidden flex flex-wrap items-center gap-x-2 gap-y-1 py-4">
        <div className="mr-auto">
          <Brand href="/home" />
        </div>
        <nav
          aria-label="Main"
          className="order-last -mx-3 flex w-full flex-wrap max-sm:[&>a]:px-3 sm:order-none sm:mx-0 sm:w-auto sm:gap-1"
        >
          <NavLink href="/home" label="Home" />
          <NavLink href="/needs" label="Needs" />
          <NavLink href="/referrals" label="Referrals" />
          {has(me, 'admin.panel.view') ? <NavLink href="/admin" label="Admin" /> : null}
        </nav>
        <ThemeControl />
        <AccountMenu name={me.user.name} email={me.user.email} image={imageAddress(me.imageId)} />
      </header>
      <main id="main" tabIndex={-1} className="shell outline-none">
        {children}
      </main>
    </div>
  );
}
