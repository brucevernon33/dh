import { Button } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Facts, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatLastDay, needTypeNames, placeText } from '@/lib/text';
import { RespondForm } from './respond-form';

export const metadata: Metadata = {
  title: 'An opportunity for you',
  robots: { index: false, follow: false },
};

export default async function LinkPage({ params }: PageProps<'/r/[code]'>) {
  const me = await requireMe();
  const { code } = await params;
  const { need, referrerName, canRespond } = await orNotFound((await serverApi()).links.get(code));
  return (
    <>
      <PageHead title={need.title} intro={`${referrerName} shared this need with you.`} />
      <Panel>
        <Facts
          items={[
            ['Description', need.description],
            ['Requester', need.requesterName],
            ['Type', `${needTypeNames[need.type]}, ${need.category}`],
            ['Place', placeText(need)],
            ['Last day', formatLastDay(need.endsAt)],
          ]}
        />
        <Section
          id="answer"
          title="Your answer"
          intro={
            canRespond
              ? `${referrerName} gets the reward if the requester accepts you. You pay nothing.`
              : undefined
          }
        >
          {canRespond ? (
            <RespondForm code={code} hasPhone={me.user.phoneNumberVerified} />
          ) : (
            <div className="grid justify-items-start gap-4">
              <p>
                You cannot answer this need through this link. The need is closed, it is your own
                link or need, or you have a referral for it.
              </p>
              <Button asChild variant="outline">
                <Link href="/referrals">See your referrals</Link>
              </Button>
            </div>
          )}
        </Section>
      </Panel>
    </>
  );
}
