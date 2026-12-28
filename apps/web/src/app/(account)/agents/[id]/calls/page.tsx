import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatTime } from '@/lib/text';

export const metadata: Metadata = { title: 'Calls of an agent' };

export default async function AgentCallsPage({
  params,
  searchParams,
}: PageProps<'/agents/[id]/calls'>) {
  await requireMe();
  const { id } = await params;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const agent = await orNotFound(api.agents.get(id));
  const { data, nextCursor } = await api.agents.calls(id, { cursor });
  return (
    <>
      <BackLink href={`/agents/${id}`}>{agent.name}</BackLink>
      <div className="-mt-6">
        <PageHead title="Calls" intro="We keep these records for 90 days. All times are in UTC." />
      </div>
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No calls">
            <p>The calls of your agent come here. We do not record their content.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((call) => (
              <li
                key={call.id}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 border-line border-t py-4 first:border-0"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium">
                    <code>{call.operation}</code>
                  </p>
                  <p className="text-[0.9375rem] text-muted">
                    {formatTime(call.createdAt)}, {call.milliseconds} ms
                  </p>
                </div>
                <Badge tone={call.result === 'ok' ? 'ok' : 'warn'}>{call.result}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Pager path={`/agents/${id}/calls`} query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
