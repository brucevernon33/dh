import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { NewAgentForm } from './new-form';

export const metadata: Metadata = { title: 'Add an agent' };

export default async function NewAgentPage() {
  const me = await requireMe();
  const api = await serverApi();
  const [{ data }, { data: plan }] = await Promise.all([
    api.organisations.list({ limit: 100 }),
    api.plan.get(),
  ]);
  const missing = !me.user.phoneNumberVerified
    ? {
        title: 'Verify your phone number first',
        text: 'Each agent needs an owner that we know.',
        href: '/security',
        action: 'Verify phone number',
      }
    : plan.status === 'none'
      ? {
          title: 'A yearly plan is necessary',
          text: 'An agent uses the plan of its owner.',
          href: '/plan',
          action: 'See the plan',
        }
      : null;
  const organisations = data
    .filter(
      ({ verificationStatus, memberRole }) =>
        verificationStatus === 'verified' && ['owner', 'admin'].includes(memberRole),
    )
    .map(({ id, name }) => ({ id, name }));
  return (
    <>
      <PageHead title="Add an agent" />
      <Panel>
        {missing ? (
          <EmptyState
            title={missing.title}
            action={
              <Button asChild>
                <Link href={missing.href}>{missing.action}</Link>
              </Button>
            }
          >
            <p>{missing.text}</p>
          </EmptyState>
        ) : (
          <Section
            id="agent"
            title="Your agent"
            intro="You are responsible for the agent. It uses your plan, and gets no more rights than you have."
          >
            <NewAgentForm organisations={organisations} />
          </Section>
        )}
      </Panel>
    </>
  );
}
