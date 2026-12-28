import { EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import { countryName } from '@/lib/text';
import { SetShare } from './set-share';

export const metadata: Metadata = { title: 'Income shares' };

export default async function CountrySharesPage() {
  const { me, refusal } = await adminGate('prices.read');
  if (refusal) return refusal;
  const api = await serverApi();
  const [{ data }, { data: countries }] = await Promise.all([
    api.admin.countryShares.list(),
    api.countries(),
  ]);
  return (
    <>
      <AdminHead
        title="Income shares"
        intro="A referral between two countries gives its commission to the country of the requester. A contract can give a part to the country of the referrer. The amounts are of the last 365 days."
        action={
          hasIn(me, 'prices.update', null) ? (
            <SetShare countries={countries.map(({ code, name }) => ({ code, name }))} />
          ) : null
        }
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No income between countries">
            <p>The first paid referral between two countries comes here.</p>
          </EmptyState>
        ) : (
          <Table label="Income shares">
            <TableHead>
              <TableRow>
                <TableHeader>Requester</TableHeader>
                <TableHeader>Referrer</TableHeader>
                <TableHeader>Share now</TableHeader>
                <TableHeader>Part of the requester country</TableHeader>
                <TableHeader>Part of the referrer country</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.map((row) => (
                <TableRow key={`${row.requesterCountry}-${row.referrerCountry}`}>
                  <TableCell>{countryName(row.requesterCountry)}</TableCell>
                  <TableCell label="Referrer">{countryName(row.referrerCountry)}</TableCell>
                  <TableCell label="Share now">{formatPercent(row.shareBps)}</TableCell>
                  <TableCell label="Part of the requester country">
                    {row.totals
                      .map(({ requesterPart, currency }) => formatMoney(requesterPart, currency))
                      .join(', ') || 'None'}
                  </TableCell>
                  <TableCell label="Part of the referrer country">
                    {row.totals
                      .map(({ income, requesterPart, currency }) =>
                        formatMoney(income - requesterPart, currency),
                      )
                      .join(', ') || 'None'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
    </>
  );
}
