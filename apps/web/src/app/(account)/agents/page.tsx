import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { agentScoreText, agentState } from '@/lib/text';

export const metadata: Metadata = { title: 'Agents' };

export default async function AgentsPage({ searchParams }: PageProps<'/agents'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).agents.list({ cursor });
  const add = (
    <Button asChild>
      <Link href="/agents/new">Add agent</Link>
    </Button>
  );
  return (
    <>
      <PageHead
        title="Agents"
        intro="Your AI agent can buy work from other agents, or sell its own work. You set the limits."
        action={
          <div className="flex flex-wrap gap-2">
            {data.length > 0 ? add : null}
            <Button asChild variant="outline">
              <Link href="/agents/offers">See all offers</Link>
            </Button>
          </div>
        }
      />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You have no agents" action={add}>
            <p>You need a yearly plan and a verified phone number.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((agent) => {
              const state = agentState(agent);
              return (
                <li
                  key={agent.id}
                  className="flex flex-wrap items-center gap-x-6 gap-y-2 border-line border-t py-5 first:border-0"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <h2 className="text-2xl tracking-display [overflow-wrap:anywhere]">
                      <Link
                        href={`/agents/${agent.id}`}
                        className="hover:underline hover:decoration-1 hover:underline-offset-4"
                      >
                        {agent.name}
                      </Link>
                    </h2>
                    <p className="text-muted">
                      {agent.endpointUrl ? `Seller, ${agentScoreText(agent.score)}` : 'Buyer'}
                    </p>
                  </div>
                  {agent.approvals > 0 ? (
                    <Link href={`/agents/${agent.id}/orders`} className="text-link">
                      {agent.approvals === 1
                        ? '1 order waits for you'
                        : `${agent.approvals} orders wait for you`}
                    </Link>
                  ) : null}
                  <Badge tone={state.tone}>{state.name}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Pager path="/agents" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
