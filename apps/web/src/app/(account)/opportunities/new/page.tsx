import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { NewOpportunityForm } from './new-form';

export const metadata: Metadata = { title: 'Send an opportunity' };

export default async function NewOpportunityPage() {
  await requireMe();
  const { data: plan } = await (await serverApi()).plan.get();
  return (
    <>
      <BackLink href="/opportunities">Opportunities</BackLink>
      <div className="-mt-6">
        <PageHead
          title="Send an opportunity"
          intro="Requesters see the text and ask you for a referral. You select which requests you accept."
        />
      </div>
      <Panel>
        {plan.status === 'none' ? (
          <EmptyState
            title="A yearly plan is necessary"
            action={
              <Button asChild>
                <Link href="/plan">See the plan</Link>
              </Button>
            }
          >
            <p>With a plan, you can send opportunities. The free action is not for them.</p>
          </EmptyState>
        ) : (
          <NewOpportunityForm />
        )}
      </Panel>
    </>
  );
}
