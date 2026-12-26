import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { BackLink, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { rewardText } from '@/lib/money';
import { LinkBox } from './link-box';
import { ReferForm } from './refer-form';

export const metadata: Metadata = { title: 'Refer a person' };

export default async function ReferPage({ params }: PageProps<'/needs/[id]/refer'>) {
  await requireMe();
  const need = await orNotFound((await serverApi()).needs.get((await params).id));
  if (!need.permissions.refer) redirect(`/needs/${need.id}`);
  return (
    <>
      <BackLink href={`/needs/${need.id}`}>{need.title}</BackLink>
      <div className="-mt-6">
        <PageHead title="Refer a person" intro={rewardText(need)} />
      </div>
      <Panel>
        <Section
          id="direct"
          title="Send a referral"
          intro="We ask the person for consent by email. The requester sees no contact data before the person agrees."
        >
          <ReferForm needId={need.id} />
        </Section>
        <Section
          id="link"
          title="Or share your link"
          intro="A person who opens your link and signs in can answer the need directly. The referral is yours."
        >
          <LinkBox needId={need.id} />
        </Section>
      </Panel>
    </>
  );
}
