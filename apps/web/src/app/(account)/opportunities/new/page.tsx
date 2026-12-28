import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { requireMe } from '@/lib/api';
import { NewOpportunityForm } from './new-form';

export const metadata: Metadata = { title: 'Send an opportunity' };

export default async function NewOpportunityPage() {
  await requireMe();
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
        <NewOpportunityForm />
      </Panel>
    </>
  );
}
