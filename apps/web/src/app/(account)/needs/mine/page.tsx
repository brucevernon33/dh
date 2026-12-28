import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NeedList, NeedTabs } from '@/components/need-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: 'Your needs' };

export default async function MyNeedsPage({ searchParams }: PageProps<'/needs/mine'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).needs.mine({ cursor });
  const add = (
    <Button asChild>
      <Link href="/needs/new">Post a need</Link>
    </Button>
  );
  return (
    <>
      <PageHead
        title="Your needs"
        intro="The needs that you posted, and the needs of your organisations."
        action={data.length > 0 ? add : undefined}
      />
      <NeedTabs />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You have no needs" action={add}>
            <p>Tell people what you look for, and set the reward for a good referral.</p>
          </EmptyState>
        ) : (
          <NeedList needs={data} showStatus />
        )}
      </Panel>
      <Pager path="/needs/mine" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
