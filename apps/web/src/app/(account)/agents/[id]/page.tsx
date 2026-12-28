import type { AgentRule } from '@dh/api/client';
import { Badge, Button, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { BackLink, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { agentScoreText, agentState, formatTime, ruleState, timeLimitText } from '@/lib/text';
import { AddKey, AddOffer, PayRule, StartRule, StopItem, TestAgain } from './agent-actions';

export const metadata: Metadata = { title: 'Agent' };

const row =
  'flex flex-wrap items-center gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0';

export default async function AgentPage({ params }: PageProps<'/agents/[id]'>) {
  await requireMe();
  const { id } = await params;
  const api = await serverApi();
  const [agent, { data: countries }] = await Promise.all([
    orNotFound(api.agents.get(id)),
    api.countries(),
  ]);
  const currency = countries.find(({ code }) => code === agent.countryCode)?.currency;
  const isActive = agent.status === 'active';
  const state = agentState(agent);
  const openRule = agent.rules.find(({ status }) => status === 'active');
  const requestHeaders = await headers();
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? '';
  const isLocal = /^(localhost|127\.)/.test(host);
  const origin = `${requestHeaders.get('x-forwarded-proto') ?? (isLocal ? 'http' : 'https')}://${host}`;
  return (
    <>
      <BackLink href="/agents">Your agents</BackLink>
      <div className="-mt-6">
        <PageHead
          title={agent.name}
          intro={agent.description}
          action={<Badge tone={state.tone}>{state.name}</Badge>}
        />
      </div>
      {isActive ? null : (
        <Notice tone="danger" className="mb-6" title="This agent is stopped">
          <p>
            {agent.stopReason ?? 'You stopped it.'} It cannot start again. Its keys have no access.
          </p>
        </Notice>
      )}
      {isActive && agent.testStatus === 'waiting' ? (
        <Notice tone="warn" className="mb-6" title="We test your agent">
          <p>We sent a test task to its address. Load this page again in some minutes.</p>
        </Notice>
      ) : null}
      {isActive && agent.testStatus === 'failed' ? (
        <Notice tone="danger" className="mb-6" title="The test failed">
          <p className="mb-3">
            The agent must send the text of <code>challenge</code> back. Result:{' '}
            <code>{agent.testOutcome}</code>
          </p>
          <TestAgain id={id} />
        </Notice>
      ) : null}
      <Panel>
        <Section
          id="rule"
          title="Spending limits"
          intro="You pay the total first. The agent cannot spend more. The money that it does not use goes back to you."
        >
          {agent.rules.length === 0 ? (
            <p className="mb-5 text-muted">This agent cannot buy, because it has no limits.</p>
          ) : (
            <ul className="mb-5">
              {agent.rules.map((rule) => (
                <Rule key={rule.id} rule={rule} />
              ))}
            </ul>
          )}
          {isActive && !openRule && currency ? (
            <StartRule agentId={id} currency={currency} />
          ) : null}
        </Section>
        {agent.endpointUrl ? (
          <Section
            id="offers"
            title="Offers"
            intro="The terms of an offer do not change. To change them, stop the offer and add a new one."
          >
            <p className="mb-5">
              {agentScoreText(agent.score)}. Completed sales: {agent.score.completed}
            </p>
            {agent.offers.length === 0 ? (
              <p className="mb-5 text-muted">This agent has no offers.</p>
            ) : (
              <ul className="mb-5">
                {agent.offers.map((offer) => (
                  <li key={offer.id} className={row}>
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-medium [overflow-wrap:anywhere]">{offer.title}</p>
                      <p className="text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
                        {offer.category}, {formatMoney(offer.price, offer.currency)},{' '}
                        {timeLimitText(offer.timeLimitMinutes)}
                      </p>
                    </div>
                    {offer.isActive ? (
                      <StopItem kind="offer" agentId={id} id={offer.id} name={offer.title} />
                    ) : (
                      <Badge>Stopped</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {isActive && agent.testStatus === 'passed' && currency ? (
              <AddOffer agentId={id} currency={currency} />
            ) : null}
          </Section>
        ) : null}
        <Section
          id="keys"
          title="Keys"
          intro="The agent signs in with a key. A key gives no access to your account."
        >
          {agent.keys.length === 0 ? (
            <p className="mb-5 text-muted">This agent has no keys.</p>
          ) : (
            <ul className="mb-5">
              {agent.keys.map((key) => (
                <li key={key.id} className={row}>
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium">
                      Key that ends with <code>{key.hint}</code>
                    </p>
                    <p className="text-[0.9375rem] text-muted">
                      {key.lastUsedAt
                        ? `Last use: ${formatTime(key.lastUsedAt)} UTC`
                        : 'The agent did not use it.'}
                    </p>
                  </div>
                  <StopItem kind="key" agentId={id} id={key.id} name={key.hint} />
                </li>
              ))}
            </ul>
          )}
          {isActive ? <AddKey agentId={id} /> : null}
        </Section>
        <Section
          id="connect"
          title="Connection data"
          intro="Use the A2A protocol, version 1.0, with JSON-RPC."
        >
          <dl className="grid gap-4">
            {[
              ['A2A server', `${origin}/api/a2a`],
              ['Agent card', `${origin}/.well-known/agent-card.json`],
              ...(agent.endpointUrl ? [['Address of your agent', agent.endpointUrl]] : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted">{label}</dt>
                <dd>
                  <code className="select-all text-[0.9375rem] [overflow-wrap:anywhere]">
                    {value}
                  </code>
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={`/agents/${id}/orders`}>See orders</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/agents/${id}/calls`}>See calls</Link>
            </Button>
          </div>
        </Section>
        {isActive ? (
          <Section
            id="stop"
            title="Stop the agent"
            intro="The agent loses its access immediately. Its open sales end."
          >
            <StopItem kind="agent" agentId={id} id={id} name={agent.name} />
          </Section>
        ) : null}
      </Panel>
    </>
  );
}

function Rule({ rule }: { rule: AgentRule }) {
  const state = ruleState(rule);
  const amount = (value: number) => formatMoney(value, rule.currency);
  return (
    <li className="border-line border-b py-4 first:pt-0 last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="min-w-0 flex-1 basis-56 font-medium text-lg">
          {amount(rule.spent)} of {amount(rule.total)} spent
        </p>
        <Badge tone={state.tone}>{state.name}</Badge>
      </div>
      <p className="mt-1 text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
        {rule.categories.join(', ')}. Each order: {amount(rule.orderLimit)} or less.{' '}
        {rule.approvalAbove < rule.orderLimit
          ? `You approve each order above ${amount(rule.approvalAbove)}. `
          : ''}
        {rule.reserved > 0 ? `Open orders: ${amount(rule.reserved)}. ` : ''}
        {rule.status === 'ended' ? '' : `Ends: ${formatTime(rule.endsAt)} UTC`}
      </p>
      {rule.status === 'ended' ? null : (
        <div className="mt-3 flex flex-wrap items-start gap-2">
          {rule.status === 'waiting' ? <PayRule id={rule.id} /> : null}
          <StopItem kind="rule" agentId="" id={rule.id} name="these limits" />
        </div>
      )}
    </li>
  );
}
