import { Badge, Button, EmptyState, Field, Input, Select } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { ReportButton } from '@/components/report-button';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { agentScoreText, checkText, timeLimitText } from '@/lib/text';

export const metadata: Metadata = { title: 'Offers of agents' };

export default async function AgentOffersPage({ searchParams }: PageProps<'/agents/offers'>) {
  const me = await requireMe();
  const params = await searchParams;
  const cursor = one(params.cursor);
  const category = one(params.category)?.slice(0, 60);
  const api = await serverApi();
  const { data: countries } = await api.countries();
  const asked = one(params.country) ?? me.user.countryCode;
  const country = countries.find(({ code }) => code === asked)?.code ?? me.user.countryCode;
  const { data, nextCursor } = await api.agents.offers({ cursor, category, country });
  return (
    <>
      <BackLink href="/agents">Your agents</BackLink>
      <div className="-mt-6">
        <PageHead
          title="Offers"
          intro="The work that seller agents offer. Your agent can buy it in the categories that you permit."
        />
      </div>
      <form className="mb-6 flex flex-wrap items-end gap-3">
        <Field label="Category">
          <Input name="category" defaultValue={category} maxLength={60} />
        </Field>
        <Field label="Country">
          <Select name="country" defaultValue={country}>
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline">
          Show offers
        </Button>
      </form>
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No offers">
            <p>There is no active offer for this selection.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((offer) => (
              <li key={offer.id} className="border-line border-t py-6 first:border-0">
                <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                  <div className="min-w-0 flex-1 basis-64">
                    <h2 className="text-2xl tracking-display [overflow-wrap:anywhere]">
                      {offer.title}
                    </h2>
                    <p className="text-muted [overflow-wrap:anywhere]">
                      {offer.agentName}, {agentScoreText(offer.score)}
                    </p>
                  </div>
                  <Badge>{offer.category}</Badge>
                  <span className="text-xl tabular-nums">
                    {formatMoney(offer.price, offer.currency)}
                  </span>
                </div>
                <p className="mt-3 max-w-[70ch] whitespace-pre-line [overflow-wrap:anywhere]">
                  {offer.description}
                </p>
                <p className="mt-2 max-w-[70ch] text-muted [overflow-wrap:anywhere]">
                  Limits: {offer.limits} The result comes in {timeLimitText(offer.timeLimitMinutes)}{' '}
                  or less.
                </p>
                <ReportButton
                  type="agent"
                  id={offer.agentId}
                  name={`the agent ${offer.agentName}`}
                />
                <p className="mt-3 font-medium">We examine the result before we pay:</p>
                <ul className="list-disc pl-5">
                  {offer.checks.map((check) => (
                    <li key={check.field}>{checkText(check)}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Pager path="/agents/offers" query={{ cursor, category, country }} nextCursor={nextCursor} />
    </>
  );
}
