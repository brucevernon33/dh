import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { ReferralList } from '@/components/referral-list';
import { requireMe, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: 'Referrals' };

export default async function ReferralsPage({ searchParams }: PageProps<'/referrals'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).referrals.list({ cursor });
  return (
    <>
      <PageHead
        title="Referrals"
        intro="The referrals that you sent, and the referrals about you. All sides see the same status."
      />
      <Panel>
        {data.length === 0 ? (
          <EmptyState
            title="You have no referrals"
            action={
              <Button asChild>
                <Link href="/needs">See open needs</Link>
              </Button>
            }
          >
            <p>Find a need, then refer a person who can fill it.</p>
          </EmptyState>
        ) : (
          <ReferralList referrals={data} />
        )}
      </Panel>
      <Pager path="/referrals" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
