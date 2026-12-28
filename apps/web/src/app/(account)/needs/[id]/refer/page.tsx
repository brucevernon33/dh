import { Button, EmptyState, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BackLink, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { rewardText } from '@/lib/money';
import { LinkBox } from './link-box';
import { ReferForm } from './refer-form';

export const metadata: Metadata = { title: 'Refer a person' };

export default async function ReferPage({ params }: PageProps<'/needs/[id]/refer'>) {
  await requireMe();
  const api = await serverApi();
  const [need, { data: plan }] = await Promise.all([
    orNotFound(api.needs.get((await params).id)),
    api.plan.get(),
  ]);
  if (!need.permissions.refer) redirect(`/needs/${need.id}`);
  const hasPlan = plan.status !== 'none';
  const canSend = hasPlan || plan.freeAction === 'available' || plan.credits > 0;
  return (
    <>
      <BackLink href={`/needs/${need.id}`}>{need.title}</BackLink>
      <div className="-mt-6">
        <PageHead title="Refer a person" intro={rewardText(need)} />
      </div>
      <Panel>
        {!canSend ? (
          <EmptyState
            title="A yearly plan is necessary"
            action={
              <Button asChild>
                <Link href="/plan">See the plan</Link>
              </Button>
            }
          >
            <p>With a plan, you can send referrals and share your link.</p>
          </EmptyState>
        ) : (
          <>
            <Section
              id="direct"
              title="Send a referral"
              intro="We ask the person for consent by email. The requester sees no contact data before the person agrees."
            >
              {hasPlan ? null : (
                <Notice className="mb-5" title="You have no plan">
                  <p>
                    {plan.freeAction === 'available'
                      ? 'This referral uses your one free action.'
                      : 'This referral uses one credit.'}
                  </p>
                </Notice>
              )}
              <ReferForm needId={need.id} />
            </Section>
            {hasPlan ? (
              <Section
                id="link"
                title="Or share your link"
                intro="A person who opens your link and signs in can answer the need directly. The referral is yours."
              >
                <LinkBox needId={need.id} />
              </Section>
            ) : null}
          </>
        )}
      </Panel>
    </>
  );
}
