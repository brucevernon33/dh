import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { countryName, formatPeriod, formatTime, positionState } from '@/lib/text';
import { CancelBid, PayPosition } from './promotion-actions';

export const metadata: Metadata = { title: 'Promotions' };

export default async function PromotionsPage({ searchParams }: PageProps<'/promotions'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data }, { data: countries }] = await Promise.all([
    api.promotions.mine({ cursor }),
    api.countries(),
  ]);
  const { bids, positions, nextCursor } = data;
  const zone = (code: string) => countries.find((item) => item.code === code)?.timeZone ?? 'UTC';
  const place = (item: { city: string | null; countryCode: string }) =>
    item.city ?? countryName(item.countryCode);
  const now = Date.now();
  return (
    <>
      <PageHead
        title="Promotions"
        intro="Show your need in one of five sponsored positions for one hour. A promotion does not change a score."
        action={
          <Button asChild>
            <Link href="/promotions/new">Promote a need</Link>
          </Button>
        }
      />
      {bids.length > 0 ? (
        <section aria-labelledby="bids" className="mb-10">
          <h2 id="bids" className="mb-3 text-2xl leading-tight">
            Open bids
          </h2>
          <Panel>
            <ul className="px-5 sm:px-8">
              {bids.map((bid) => {
                const time = formatPeriod(bid.startsAt, zone(bid.countryCode));
                return (
                  <li
                    key={bid.id}
                    className="flex flex-wrap items-center gap-x-6 gap-y-3 border-line border-t py-5 first:border-0"
                  >
                    <div className="min-w-0 flex-1 basis-56">
                      <h3 className="font-medium text-lg tracking-normal [overflow-wrap:anywhere]">
                        {bid.needTitle ?? 'A need that is not available'}
                      </h3>
                      <p className="text-muted">
                        {time}, {place(bid)}
                      </p>
                    </div>
                    <span className="font-medium">
                      {formatMoney(bid.amount, bid.currency)} or less
                    </span>
                    <CancelBid id={bid.id} time={time} />
                  </li>
                );
              })}
            </ul>
          </Panel>
        </section>
      ) : null}
      <section aria-labelledby="positions">
        <h2 id="positions" className="mb-3 text-2xl leading-tight">
          Positions
        </h2>
        <Panel>
          {positions.length === 0 ? (
            <EmptyState title="You have no positions" as="h3">
              <p>A position that you win or buy comes here.</p>
            </EmptyState>
          ) : (
            <ul className="px-5 sm:px-8">
              {positions.map((item) => {
                const { name, tone } = positionState(item);
                const canPay =
                  item.status === 'waiting' && new Date(item.payBefore).getTime() > now;
                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-x-6 gap-y-3 border-line border-t py-5 first:border-0"
                  >
                    <div className="min-w-0 flex-1 basis-56">
                      <h3 className="font-medium text-lg tracking-normal [overflow-wrap:anywhere]">
                        {item.needTitle ?? 'A need that is not available'}
                      </h3>
                      <p className="text-muted">
                        Position {item.number},{' '}
                        {formatPeriod(item.startsAt, zone(item.countryCode))}, {place(item)}
                      </p>
                      {canPay ? (
                        <p className="text-muted">Pay before {formatTime(item.payBefore)} UTC</p>
                      ) : null}
                    </div>
                    <span className="font-medium">
                      {formatMoney(item.price, item.currency)} without tax
                    </span>
                    <Badge tone={tone}>{name}</Badge>
                    {canPay ? <PayPosition id={item.id} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Pager path="/promotions" query={{ cursor }} nextCursor={nextCursor ?? undefined} />
      </section>
    </>
  );
}
