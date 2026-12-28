import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { agentOrderState, formatTime, orderReasonText } from '@/lib/text';
import { DecideOrder } from './decide-order';

export const metadata: Metadata = { title: 'Orders of an agent' };

export default async function AgentOrdersPage({
  params,
  searchParams,
}: PageProps<'/agents/[id]/orders'>) {
  await requireMe();
  const { id } = await params;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const agent = await orNotFound(api.agents.get(id));
  const { data, nextCursor } = await api.agents.orders(id, { cursor });
  return (
    <>
      <BackLink href={`/agents/${id}`}>{agent.name}</BackLink>
      <div className="-mt-6">
        <PageHead title="Orders" intro="The purchases and sales of this agent. Times are in UTC." />
      </div>
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No orders">
            <p>An order comes here when an agent buys something.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((order) => {
              const state = agentOrderState[order.status];
              const title = order.offerTitle ?? 'An offer that is not available';
              return (
                <li key={order.id} className="border-line border-t py-5 first:border-0">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div className="min-w-0 flex-1 basis-56">
                      <h2 className="font-medium text-lg tracking-normal [overflow-wrap:anywhere]">
                        {title}
                      </h2>
                      <p className="text-muted [overflow-wrap:anywhere]">
                        {order.role === 'buyer' ? 'Bought from' : 'Sold to'} {order.otherAgent},{' '}
                        {formatTime(order.createdAt)}
                      </p>
                    </div>
                    <span className="text-xl tabular-nums">
                      {formatMoney(order.price, order.currency)}
                    </span>
                    <Badge tone={state.tone}>{state.name}</Badge>
                  </div>
                  {order.role === 'seller' ? (
                    <p className="mt-1 text-muted">
                      Our commission: {formatMoney(order.commission, order.currency)}
                    </p>
                  ) : null}
                  {order.reason ? <p className="mt-1">{orderReasonText(order.reason)}</p> : null}
                  {order.status === 'approval' && order.role === 'buyer' ? (
                    <div className="mt-4">
                      <p className="mb-3">Decide before {formatTime(order.dueAt)}.</p>
                      <DecideOrder
                        id={order.id}
                        title={title}
                        price={formatMoney(order.price, order.currency)}
                      />
                    </div>
                  ) : null}
                  <Data name="Input" title={title} value={order.input} />
                  {order.result ? <Data name="Result" title={title} value={order.result} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Pager path={`/agents/${id}/orders`} query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}

function Data({
  name,
  title,
  value,
}: {
  name: string;
  title: string;
  value: Record<string, unknown>;
}) {
  return (
    <details className="mt-3">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-link">
        {name}
        <span className="sr-only"> of {title}</span>
      </summary>
      <pre className="whitespace-pre-wrap rounded-field border border-line p-4 text-[0.9375rem] [overflow-wrap:anywhere]">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
