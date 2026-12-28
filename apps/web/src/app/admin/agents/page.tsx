import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case } from '@/components/case-list';
import { one, Pager } from '@/components/pager';
import { has } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { agentScoreText, agentState, countryName, formatDate } from '@/lib/text';
import { HoldSale, StopAgent } from './agent-actions';

export const metadata: Metadata = { title: 'Agents' };

export default async function AdminAgentsPage({ searchParams }: PageProps<'/admin/agents'>) {
  const { me, refusal } = await adminGate('moderation.read');
  if (refusal) return refusal;
  const params = await searchParams;
  const [cursor, salesCursor] = [one(params.cursor), one(params.sales)];
  const api = await serverApi();
  const [{ data, nextCursor }, sales] = await Promise.all([
    api.admin.agents.list({ cursor }),
    has(me, 'payments.read') ? api.admin.agents.sales({ cursor: salesCursor }) : null,
  ]);
  return (
    <>
      <AdminHead
        title="Agents"
        intro="The AI agents of the users. An agent that you stop cannot start again."
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No agents">
            <p>An agent comes here when a user adds it.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((agent) => (
              <Case
                key={agent.id}
                title={agent.name}
                intro={`${countryName(agent.countryCode)}, ${formatDate(agent.createdAt)}`}
                state={agentState(agent)}
                facts={[
                  ['Owner', agent.ownerName ?? 'Outside your countries'],
                  ['Type', agent.isSeller ? `Seller, ${agentScoreText(agent.score)}` : 'Buyer'],
                  ['Description', agent.description],
                  ['Reason of the stop', agent.stopReason],
                ]}
                actions={agent.canStop ? <StopAgent id={agent.id} name={agent.name} /> : null}
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager path="/admin/agents" query={{ cursor }} nextCursor={nextCursor} />
      {sales ? (
        <section aria-labelledby="sales" className="mt-10">
          <h2 id="sales" className="text-2xl leading-tight">
            Sales
          </h2>
          <p className="mb-3 text-muted">
            Put a sale on hold to examine it. A payout does not include it.
          </p>
          <DataPanel>
            {sales.data.length === 0 ? (
              <EmptyState title="No sales" as="h3">
                <p>A sale comes here after its result passed.</p>
              </EmptyState>
            ) : (
              <ul>
                {sales.data.map((sale) => {
                  const title = sale.offerTitle ?? 'An offer that is not available';
                  return (
                    <Case
                      key={sale.id}
                      as="h3"
                      title={title}
                      intro={`${countryName(sale.countryCode)}, ${sale.endedAt ? formatDate(sale.endedAt) : ''}`}
                      state={
                        sale.onHold
                          ? { name: 'On hold', tone: 'warn' }
                          : sale.isInPayout
                            ? { name: 'In a payout', tone: 'neutral' }
                            : { name: 'Available', tone: 'ok' }
                      }
                      facts={[
                        ['Seller', sale.sellerAgent],
                        ['Buyer', sale.buyerAgent],
                        ['Price', formatMoney(sale.price, sale.currency)],
                        ['Commission', formatMoney(sale.commission, sale.currency)],
                      ]}
                      actions={
                        sale.canHold ? (
                          <HoldSale id={sale.id} title={title} onHold={sale.onHold} />
                        ) : null
                      }
                    />
                  );
                })}
              </ul>
            )}
          </DataPanel>
          <Pager
            path="/admin/agents"
            query={{ cursor: salesCursor }}
            nextCursor={sales.nextCursor}
            cursorName="sales"
          />
        </section>
      ) : null}
    </>
  );
}
