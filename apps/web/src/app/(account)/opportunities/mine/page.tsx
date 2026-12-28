import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { OpportunityList, OpportunityTabs } from '@/components/opportunity-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: 'Your opportunities' };

export default async function MyOpportunitiesPage({
  searchParams,
}: PageProps<'/opportunities/mine'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).opportunities.mine({ cursor });
  return (
    <>
      <PageHead
        title="Your opportunities"
        intro="The opportunities that you sent, and their state."
        action={
          <Button asChild>
            <Link href="/opportunities/new">Send an opportunity</Link>
          </Button>
        }
      />
      <OpportunityTabs />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You have no opportunities">
            <p>Tell requesters about a person or a lead that you know.</p>
          </EmptyState>
        ) : (
          <OpportunityList items={data} showStatus />
        )}
      </Panel>
      <Pager path="/opportunities/mine" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
