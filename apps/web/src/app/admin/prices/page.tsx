import type { AdminPrice, CountryPriceOverview } from '@dh/api/client';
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
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import {
  countryName,
  countryStatusNames,
  formatTime,
  priceStatusNames,
  statusTone,
} from '@/lib/text';
import { CountrySettings, PriceLevels } from './country-settings';
import { PriceActions, ProposePrice } from './price-actions';

export const metadata: Metadata = { title: 'Prices' };

export default async function AdminPricesPage({ searchParams }: PageProps<'/admin/prices'>) {
  const { me, refusal } = await adminGate('prices.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data, nextCursor }, { data: countries }, { data: overview }] = await Promise.all([
    api.admin.prices.list({ cursor }),
    api.countries(),
    api.admin.prices.overview(),
  ]);
  const isGlobal = me.permissions.some(
    ({ permission, countryCode }) => permission === 'prices.update' && countryCode === null,
  );
  const own = countries.filter(({ code }) => hasIn(me, 'prices.update', code));
  return (
    <>
      <AdminHead
        title="Prices"
        intro="One superadmin proposes a price, and a second one approves it. A paid year keeps its price."
        action={
          own.length > 0 ? (
            <ProposePrice
              countries={own.map(({ code, name, currency }) => ({ code, name, currency }))}
            />
          ) : null
        }
      />
      <h2 className="mb-4 text-2xl leading-tight">Countries</h2>
      <DataPanel>
        <Table label="Prices of the countries">
          <TableHead>
            <TableRow>
              <TableHeader>Country</TableHeader>
              <TableHeader>Plan price</TableHeader>
              <TableHeader>Paid users</TableHeader>
              <TableHeader>Income in 365 days</TableHeader>
              <TableHeader>Provider</TableHeader>
              <TableHeader>Limits</TableHeader>
              <TableHeader>
                <span className="sr-only">Action</span>
              </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {overview.map((country) => {
              const money = (amount: number) => formatMoney(amount, country.currency);
              return (
                <TableRow key={country.countryCode}>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{country.countryName}</span>
                      <Badge tone={statusTone[country.status]}>
                        {countryStatusNames[country.status]}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell label="Plan price">
                    {country.planPrice === null ? 'No price' : money(country.planPrice)}
                  </TableCell>
                  <TableCell label="Paid users">{country.paidUsers}</TableCell>
                  <TableCell label="Income in 365 days">{money(country.income)}</TableCell>
                  <TableCell label="Provider">{country.provider}</TableCell>
                  <TableCell label="Limits">
                    {money(country.minPlanPrice)} to {money(country.maxPlanPrice)}
                  </TableCell>
                  <TableCell className="lg:text-right">
                    {hasIn(me, 'prices.update', country.countryCode) ? (
                      <span className="flex flex-wrap gap-2 lg:justify-end">
                        <PriceLevels country={country} />
                        <CountrySettings country={country} canLimit={isGlobal} />
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DataPanel>
      <h2 className="mt-10 mb-4 text-2xl leading-tight">Price history</h2>
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No prices">
            <p>Propose the first price of a country.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((price) => (
              <li key={price.id} className="border-line border-t py-5 first:border-0">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-72">
                    <h2 className="font-medium text-lg tracking-normal">
                      {countryName(price.countryCode)}:{' '}
                      {formatMoney(price.planPrice, price.currency)}
                    </h2>
                    <p className="text-muted">
                      Tax {formatPercent(price.taxBps)}, commission{' '}
                      {formatPercent(price.commissionBps)}, promotion{' '}
                      {formatMoney(price.promotionPrice, price.currency)} for one hour. Starts{' '}
                      {formatTime(price.startsAt)} UTC
                    </p>
                    <Preview
                      price={price}
                      country={overview.find((item) => item.countryCode === price.countryCode)}
                    />
                    <p className="mt-1 [overflow-wrap:anywhere]">{price.reason}</p>
                    <p className="text-muted [overflow-wrap:anywhere]">
                      {price.proposedByName
                        ? `Proposed by ${price.proposedByName}`
                        : 'The first price of the system'}
                      {price.approvedByName ? `, approved by ${price.approvedByName}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={statusTone[price.status]}>{priceStatusNames[price.status]}</Badge>
                    {hasIn(me, 'prices.update', price.countryCode) ? (
                      <PriceActions
                        id={price.id}
                        name={`${countryName(price.countryCode)}, ${formatMoney(price.planPrice, price.currency)}`}
                        canApprove={price.canApprove}
                        canCancel={price.canCancel}
                      />
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager path="/admin/prices" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}

/** What new and current users will pay before a change starts (rule 22.4). */
function Preview({
  price,
  country,
}: {
  price: AdminPrice;
  country: CountryPriceOverview | undefined;
}) {
  const isOpen =
    price.status === 'proposed' ||
    (price.status === 'approved' && new Date(price.startsAt).getTime() > Date.now());
  if (!isOpen || !country || country.planPrice === null) return null;
  const isHigher = price.planPrice > country.planPrice;
  return (
    <p className="mt-1">
      New users pay {formatMoney(price.planPrice, price.currency)} without tax. They pay{' '}
      {formatMoney(country.planPrice, price.currency)} now. {country.paidUsers} paid users keep
      their paid year.{' '}
      {isHigher
        ? 'Their renewal costs the higher price 34 days after the start.'
        : 'Their renewal costs the new price from the start.'}
    </p>
  );
}
