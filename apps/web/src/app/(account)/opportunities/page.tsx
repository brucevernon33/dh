import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { OpportunityList, OpportunityTabs } from '@/components/opportunity-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: 'Opportunities' };

export default async function OpportunitiesPage({ searchParams }: PageProps<'/opportunities'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).opportunities.list({ cursor });
  return (
    <>
      <PageHead
        title="Opportunities"
        intro="Referrers offer these persons and leads before a need exists. Ask for one with your published need."
        action={
          <Button asChild>
            <Link href="/opportunities/new">Send an opportunity</Link>
          </Button>
        }
      />
      <OpportunityTabs />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No opportunities yet">
            <p>
              Do you know a person or a lead that a company can use? Send the first opportunity.
            </p>
          </EmptyState>
        ) : (
          <OpportunityList items={data} />
        )}
      </Panel>
      <Pager path="/opportunities" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
