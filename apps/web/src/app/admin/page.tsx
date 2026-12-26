import type { AdminOverview } from '@dh/api/client';
import { EmptyState } from '@dh/ui';
import Link from 'next/link';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { serverApi } from '@/lib/api';

const number = new Intl.NumberFormat('en');

type Row = { label: string; total: number; href?: string; facts: [string, number][] };

function rowsOf(overview: AdminOverview): Row[] {
  const { users, organisations, roles, countries } = overview;
  const rows: Row[] = [];
  if (users) {
    rows.push({
      label: 'Users',
      total: users.total,
      href: '/admin/users',
      facts: [
        ['active', users.active],
        ['suspended', users.suspended],
      ],
    });
  }
  if (organisations) {
    rows.push({
      label: 'Organisations',
      total: organisations.total,
      facts: [['verified', organisations.verified]],
    });
  }
  if (roles) {
    rows.push({ label: 'Active roles', total: roles.active, href: '/admin/roles', facts: [] });
  }
  if (countries) {
    rows.push({
      label: 'Countries',
      total: countries.total,
      href: '/admin/countries',
      facts: [['open', countries.active]],
    });
  }
  return rows;
}

export default async function OverviewPage() {
  const { me, refusal } = await adminGate('admin.panel.view');
  if (refusal) return refusal;
  const overview = (await (await serverApi()).admin.overview()).data;
  const rows = rowsOf(overview);
  const countries = me.permissions
    .filter((grant) => grant.permission === 'admin.panel.view')
    .map((grant) => grant.countryCode);
  const scope = countries.includes(null)
    ? 'All countries'
    : [...new Set(countries)].sort().join(', ');

  return (
    <>
      <AdminHead title="Overview" intro={`Your scope: ${scope}`} />
      <DataPanel>
        {rows.length === 0 ? (
          <EmptyState title="No totals for your role">
            <p>Use the menu to open the pages of your role.</p>
          </EmptyState>
        ) : (
          <dl>
            {rows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 border-line border-b py-4 last:border-0 sm:grid-cols-[12rem_7rem_minmax(0,1fr)]"
              >
                <dt className="text-lg">
                  {row.href ? (
                    <Link href={row.href} className="inline-flex min-h-11 items-center text-link">
                      {row.label}
                    </Link>
                  ) : (
                    <span className="inline-flex min-h-11 items-center">{row.label}</span>
                  )}
                </dt>
                <dd className="text-right text-[2.25rem] leading-none tracking-display tabular-nums [font-weight:300]">
                  {number.format(row.total)}
                </dd>
                <dd className="col-span-2 flex flex-wrap gap-x-6 text-muted tabular-nums sm:col-span-1 sm:pl-6">
                  {row.facts.map(([label, value]) => (
                    <span key={label}>
                      <span className="font-medium text-ink">{number.format(value)}</span> {label}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </DataPanel>
    </>
  );
}
