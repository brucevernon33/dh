import { Button, EmptyState, Field, Select } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { hrefWith, one } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import { countryName, formatPeriod } from '@/lib/text';
import { BidAction, BuyPosition } from '../promotion-actions';

export const metadata: Metadata = { title: 'Promote a need' };

const DAY = 86_400_000;
const PATH = '/promotions/new';

export default async function NewPromotionPage({ searchParams }: PageProps<'/promotions/new'>) {
  await requireMe();
  const values = await searchParams;
  const api = await serverApi();
  const now = Date.now();
  const [{ data: mine }, { data: plan }] = await Promise.all([
    api.needs.mine({ limit: 100 }),
    api.plan.get(),
  ]);
  const needs = mine.filter(
    (need) =>
      need.status === 'published' &&
      need.isRequester &&
      !need.isHidden &&
      new Date(need.endsAt).getTime() > now,
  );
  const need = needs.find(({ id }) => id === one(values.need)) ?? needs[0];
  const head = (
    <>
      <BackLink href="/promotions">Promotions</BackLink>
      <div className="-mt-6">
        <PageHead
          title="Promote a need"
          intro="Bids are open from 7 days until 2 hours before the hour. After that, you can buy a free position."
        />
      </div>
    </>
  );
  if (!need || plan.status === 'none') {
    return (
      <>
        {head}
        <Panel>
          {need ? (
            <EmptyState
              title="A yearly plan is necessary"
              action={
                <Button asChild>
                  <Link href="/plan">See the plan</Link>
                </Button>
              }
            >
              <p>The free action does not include a promotion.</p>
            </EmptyState>
          ) : (
            <EmptyState
              title="You have no public need"
              action={
                <Button asChild>
                  <Link href="/needs/new">Post a need</Link>
                </Button>
              }
            >
              <p>Publish a need first. Then you can promote it.</p>
            </EmptyState>
          )}
        </Panel>
      </>
    );
  }
  const { data: cities } = await api.promotions.cities(need.countryCode);
  const city = cities.find(({ placeId }) => placeId === one(values.place));
  const day = Math.min(Math.max(Math.trunc(Number(one(values.day) ?? 0)) || 0, 0), 6);
  const { data } = await api.promotions.periods({
    country: need.countryCode,
    placeId: city?.placeId,
    from: day > 0 ? new Date(now + day * DAY).toISOString() : undefined,
  });
  const query = { need: need.id, place: city?.placeId };
  const total = (amount: number) => formatMoney(amount, data.currency);
  return (
    <>
      {head}
      <form action={PATH} className="mb-6 flex flex-wrap items-end gap-4">
        <Field label="Need" className="min-w-0 flex-1 basis-64">
          <Select name="need" defaultValue={need.id}>
            {needs.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Place" className="min-w-0 flex-1 basis-48">
          <Select name="place" defaultValue={city?.placeId ?? ''}>
            <option value="">{countryName(need.countryCode)}, all users</option>
            {cities.map((item) => (
              <option key={item.placeId} value={item.placeId}>
                {item.city}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline">
          Show hours
        </Button>
      </form>
      <p className="mb-3 text-muted">
        Times are local ({data.timeZone}). Prices do not include the tax of{' '}
        {formatPercent(data.taxBps)}.
      </p>
      <Panel>
        <ul className="px-5 sm:px-8">
          {data.items
            .filter(({ state }) => state !== 'closed')
            .map((item) => {
              const time = formatPeriod(item.startsAt, data.timeZone);
              const purchase = {
                needId: need.id,
                placeId: city?.placeId ?? null,
                startsAt: item.startsAt,
              };
              return (
                <li
                  key={item.startsAt}
                  className="flex flex-wrap items-center gap-x-6 gap-y-3 border-line border-t py-4 first:border-0"
                >
                  <div className="min-w-0 flex-1 basis-48">
                    <h2 className="font-medium text-lg tracking-normal">{time}</h2>
                    <p className="text-muted">
                      {item.state === 'bid'
                        ? `Minimum ${total(item.minimumPrice)}, step ${total(item.priceStep)}`
                        : `${item.free} of 5 positions are free`}
                      {item.ownBid ? `. Your bid: ${total(item.ownBid.amount)}` : ''}
                    </p>
                  </div>
                  {item.state === 'bid' ? (
                    <BidAction
                      purchase={purchase}
                      time={time}
                      minimum={item.minimumPrice}
                      current={item.ownBid?.amount ?? null}
                      currency={data.currency}
                      tax={formatPercent(data.taxBps)}
                    />
                  ) : item.free > 0 ? (
                    <BuyPosition
                      purchase={purchase}
                      time={time}
                      total={total(item.minimumPrice + item.tax)}
                    />
                  ) : null}
                </li>
              );
            })}
        </ul>
      </Panel>
      <nav aria-label="Days" className="mt-4 flex flex-wrap justify-end gap-2">
        {day > 0 ? (
          <Button asChild variant="quiet">
            <Link href={hrefWith(PATH, { ...query, day: day > 1 ? String(day - 1) : undefined })}>
              24 hours before
            </Link>
          </Button>
        ) : null}
        {day < 6 ? (
          <Button asChild variant="outline">
            <Link href={hrefWith(PATH, { ...query, day: String(day + 1) })}>Next 24 hours</Link>
          </Button>
        ) : null}
      </nav>
    </>
  );
}
