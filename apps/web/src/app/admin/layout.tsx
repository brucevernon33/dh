import type { Permission } from '@dh/api/client';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AccountMenu } from '@/components/account-menu';
import { Brand } from '@/components/brand';
import { NavLink } from '@/components/nav-link';
import { ThemeControl } from '@/components/theme-control';
import { has, hasIn } from '@/lib/access';
import { requireMe } from '@/lib/api';
import { imageAddress } from '@/lib/text';

export const metadata: Metadata = { title: { default: 'Admin', template: '%s · Admin' } };

const sections: {
  href: string;
  label: string;
  permission: Permission;
  exact?: boolean;
  isGlobal?: boolean;
}[] = [
  { href: '/admin', label: 'Overview', permission: 'admin.panel.view', exact: true },
  { href: '/admin/users', label: 'Users', permission: 'users.read' },
  { href: '/admin/roles', label: 'Roles', permission: 'roles.read' },
  { href: '/admin/countries', label: 'Countries', permission: 'countries.read' },
  { href: '/admin/reports', label: 'Reports', permission: 'moderation.read' },
  { href: '/admin/removals', label: 'Removals', permission: 'moderation.read' },
  { href: '/admin/appeals', label: 'Appeals', permission: 'appeals.decide' },
  { href: '/admin/sign-ups', label: 'Sign-ups', permission: 'sign_ups.manage' },
  { href: '/admin/country-checks', label: 'Country checks', permission: 'sign_ups.manage' },
  { href: '/admin/organisations', label: 'Organisations', permission: 'organisations.verify' },
  { href: '/admin/privacy', label: 'Privacy', permission: 'privacy.manage' },
  { href: '/admin/disputes', label: 'Disputes', permission: 'disputes.read' },
  { href: '/admin/payments', label: 'Payments', permission: 'payments.read' },
  { href: '/admin/rewards', label: 'Rewards', permission: 'payments.read' },
  { href: '/admin/payouts', label: 'Payouts', permission: 'payments.read' },
  { href: '/admin/prices', label: 'Prices', permission: 'prices.read' },
  { href: '/admin/country-shares', label: 'Income shares', permission: 'prices.read' },
  { href: '/admin/promotions', label: 'Promotions', permission: 'moderation.read' },
  { href: '/admin/agents', label: 'Agents', permission: 'moderation.read' },
  { href: '/admin/partners', label: 'Partners', permission: 'partners.manage' },
  {
    href: '/admin/assistant',
    label: 'Assistant',
    permission: 'assistant.update',
    isGlobal: true,
  },
  { href: '/admin/audit', label: 'Audit log', permission: 'audit.read' },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const me = await requireMe();
  const open = has(me, 'admin.panel.view') && me.authStrength !== 'password';
  return (
    <div className="atmosphere-calm min-h-dvh overflow-x-clip pb-16">
      <header className="shell flex items-center gap-2 py-3">
        <Brand href="/home" />
        <span className="hidden border-line border-l pl-3 text-muted sm:inline">Admin</span>
        <div className="ml-auto flex items-center gap-2">
          <NavLink href="/home" label="Home" className="hidden sm:inline-flex" />
          <ThemeControl />
          <AccountMenu name={me.user.name} email={me.user.email} image={imageAddress(me.imageId)} />
        </div>
      </header>
      <div className="shell mt-2 gap-8 lg:grid lg:grid-cols-[10.5rem_minmax(0,1fr)]">
        {open ? (
          <nav
            aria-label="Admin"
            className="-mx-1 mb-4 flex flex-wrap gap-1 self-start lg:sticky lg:top-6 lg:mx-0 lg:mt-1 lg:grid"
          >
            {sections
              .filter(({ permission, isGlobal }) =>
                isGlobal ? hasIn(me, permission, null) : has(me, permission),
              )
              .map((section) => (
                <NavLink
                  key={section.href}
                  href={section.href}
                  label={section.label}
                  exact={section.exact ?? false}
                />
              ))}
          </nav>
        ) : null}
        <main
          id="main"
          tabIndex={-1}
          className={`min-w-0 outline-none ${open ? '' : 'lg:col-span-2'}`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
