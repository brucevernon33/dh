import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import { countryName, formatTime, priceStatusNames, statusTone } from '@/lib/text';
import { PriceActions, ProposePrice } from './price-actions';

export const metadata: Metadata = { title: 'Prices' };

export default async function AdminPricesPage({ searchParams }: PageProps<'/admin/prices'>) {
  const { me, refusal } = await adminGate('prices.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data, nextCursor }, { data: countries }] = await Promise.all([
    api.admin.prices.list({ cursor }),
    api.countries(),
  ]);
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
