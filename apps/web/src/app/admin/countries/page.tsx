import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { has, hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { countryStatusNames, statusTone } from '@/lib/text';
import { CountryAction } from './country-action';

export const metadata: Metadata = { title: 'Countries' };

export default async function CountriesPage() {
  const { me, refusal } = await adminGate('countries.read');
  if (refusal) return refusal;
  const countries = (await (await serverApi()).admin.countries.list()).data;
  const canAct = has(me, 'countries.update');

  return (
    <>
      <AdminHead title="Countries" intro="People can create accounts only in active countries." />
      <DataPanel>
        {countries.length === 0 ? (
          <EmptyState title="No countries in your scope">
            <p>A superadmin can give you a role for a country.</p>
          </EmptyState>
        ) : (
          <Table label="Countries">
            <TableHead>
              <TableRow>
                <TableHeader>Country</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>Currency</TableHeader>
                <TableHeader>Language</TableHeader>
                <TableHeader>Time zone</TableHeader>
                {canAct ? (
                  <TableHeader>
                    <span className="sr-only">Action</span>
                  </TableHeader>
                ) : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {countries.map((country) => (
                <TableRow key={country.code}>
                  <TableCell>
                    <span>
                      <span className="font-medium">{country.name}</span>{' '}
                      <span className="text-muted">{country.code}</span>
                    </span>
                  </TableCell>
                  <TableCell label="Status">
                    <span>
                      <Badge tone={statusTone[country.status]}>
                        {countryStatusNames[country.status]}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell label="Currency">{country.currency}</TableCell>
                  <TableCell label="Language">{country.defaultLocale}</TableCell>
                  <TableCell label="Time zone">{country.timeZone.replaceAll('_', ' ')}</TableCell>
                  {canAct ? (
                    <TableCell className="lg:text-right">
                      {hasIn(me, 'countries.update', country.code) ? (
                        <CountryAction
                          country={{
                            code: country.code,
                            name: country.name,
                            status: country.status,
                          }}
                        />
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
    </>
  );
}
