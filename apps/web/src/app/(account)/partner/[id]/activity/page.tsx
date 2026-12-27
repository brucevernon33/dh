import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { deliveryState, formatTime, referralStatusNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Calls and messages' };

const row = 'flex flex-wrap items-center gap-x-6 gap-y-2 border-line border-t py-4 first:border-0';

export default async function PartnerActivityPage({
  params,
  searchParams,
}: PageProps<'/partner/[id]/activity'>) {
  await requireMe();
  const { id } = await params;
  const query = await searchParams;
  const [calls, messages] = [one(query.calls), one(query.messages)];
  const api = await serverApi();
  const partner = await orNotFound(api.partners.get(id));
  const [callPage, messagePage] = await Promise.all([
    api.partners.calls(id, { cursor: calls }),
    api.partners.deliveries(id, { cursor: messages }),
  ]);
  const names = new Map(partner.clients.map(({ clientId, name }) => [clientId, name]));
  const path = `/partner/${id}/activity`;
  return (
    <>
      <BackLink href={`/partner/${id}`}>{partner.name}</BackLink>
      <div className="-mt-6">
        <PageHead
          title="Calls and messages"
          intro="We keep these records for 90 days. All times are in UTC."
        />
      </div>
      <h2 className="mb-3 text-2xl">Messages to your webhooks</h2>
      <Panel>
        {messagePage.data.length === 0 ? (
          <EmptyState title="No messages">
            <p>A message goes out when a referral of your partner changes.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {messagePage.data.map((message) => {
              const state = deliveryState[message.status];
              return (
                <li key={message.id} className={row}>
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="font-medium [overflow-wrap:anywhere]">
                      {referralStatusNames[message.referralStatus]}: {message.referralId}
                    </p>
                    <p className="text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
                      {formatTime(message.createdAt)} to {message.url}. Attempts: {message.attempts}
                      {message.result && message.result !== 'ok'
                        ? `. Result: ${message.result}`
                        : ''}
                    </p>
                  </div>
                  <Badge tone={state.tone}>{state.name}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <PagerFor path={path} name="messages" cursor={messages} next={messagePage.nextCursor} />
      <h2 className="mt-10 mb-3 text-2xl">Calls to the API and the MCP server</h2>
      <Panel>
        {callPage.data.length === 0 ? (
          <EmptyState title="No calls">
            <p>The calls of your applications come here. We do not record their content.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {callPage.data.map((call) => (
              <li key={call.id} className={row}>
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium">
                    <code>{call.operation}</code>
                  </p>
                  <p className="text-[0.9375rem] text-muted">
                    {formatTime(call.createdAt)}, {names.get(call.clientId) ?? call.clientId},{' '}
                    {call.channel === 'mcp' ? 'MCP' : 'REST'}, {call.milliseconds} ms
                  </p>
                </div>
                <Badge tone={call.result === 'ok' ? 'ok' : 'warn'}>{call.result}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <PagerFor path={path} name="calls" cursor={calls} next={callPage.nextCursor} />
    </>
  );
}

/** This page has two lists. Thus, each list has its own name for the cursor. */
function PagerFor({
  path,
  name,
  cursor,
  next,
}: {
  path: string;
  name: 'calls' | 'messages';
  cursor: string | undefined;
  next: string | undefined;
}) {
  return <Pager path={path} query={{ cursor }} nextCursor={next} cursorName={name} />;
}
