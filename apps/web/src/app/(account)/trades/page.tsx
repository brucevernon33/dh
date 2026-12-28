import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { MoneyList } from '@/components/money-list';
import { NeedTabs } from '@/components/need-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { countryName, formatDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Completed trades' };

export default async function TradesPage({ searchParams }: PageProps<'/trades'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).trades({ cursor });
  return (
    <>
      <PageHead
        title="Completed trades"
        intro="These referrals and agent sales had success. We show a price range and no names."
      />
      <NeedTabs />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No completed trades yet">
            <p>A trade shows here after its success and its payment.</p>
          </EmptyState>
        ) : (
          <MoneyList
            items={data.map((trade, index) => ({
              id: `${trade.completedOn}-${index}`,
              title: trade.category,
              badge: <Badge>{trade.kind === 'referral' ? 'Referral' : 'Agent sale'}</Badge>,
              detail: `${countryName(trade.countryCode)}, ${formatDate(trade.completedOn)}`,
              amount: `${formatMoney(trade.lowest, trade.currency)} to ${formatMoney(trade.highest, trade.currency)}`,
            }))}
          />
        )}
      </Panel>
      <Pager path="/trades" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
