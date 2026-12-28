import { Badge, Button, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { BackLink, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import {
  formatDate,
  partnerModeNames,
  partnerStatusNames,
  scopeText,
  statusTone,
} from '@/lib/text';
import { AddApplication, AddTestUser, AddWebhook, SendReport, StopItem } from './partner-actions';

export const metadata: Metadata = { title: 'Partner' };

export default async function PartnerPage({ params }: PageProps<'/partner/[id]'>) {
  await requireMe();
  const { id } = await params;
  const api = await serverApi();
  const partner = await orNotFound(api.partners.get(id));
  const isActive = partner.status === 'active';
  const [{ data: reports }, { data: countries }] = await Promise.all([
    api.partners.reports(id),
    api.countries(),
  ]);
  const currency = countries.find(({ code }) => code === partner.countryCode)?.currency;
  const requestHeaders = await headers();
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? '';
  const isLocal = /^(localhost|127\.)/.test(host);
  const origin = `${requestHeaders.get('x-forwarded-proto') ?? (isLocal ? 'http' : 'https')}://${host}`;
  return (
    <>
      <BackLink href="/partner">All partners</BackLink>
      <div className="-mt-6">
        <PageHead
          title={partner.name}
          intro={partner.website}
          action={
            <div className="flex flex-wrap gap-2">
              <Badge>{partnerModeNames[partner.mode]}</Badge>
              <Badge tone={statusTone[partner.status]}>{partnerStatusNames[partner.status]}</Badge>
            </div>
          }
        />
      </div>
      {partner.status === 'waiting' ? (
        <Notice tone="warn" className="mb-6" title="An administrator examines your request">
          <p>You can add applications after the approval. We send you an email.</p>
        </Notice>
      ) : null}
      {partner.status === 'stopped' ? (
        <Notice tone="danger" className="mb-6" title="This partner is stopped">
          <p>{partner.decision ?? 'Its applications have no access.'}</p>
        </Notice>
      ) : null}
      <Panel>
        <Section
          id="applications"
          title="Applications"
          intro="Each application has its own name and rights. An administrator approves it before people can connect."
        >
          {partner.clients.length === 0 ? (
            <p className="mb-5 text-muted">You have no applications.</p>
          ) : (
            <ul className="mb-5">
              {partner.clients.map((client) => (
                <li
                  key={client.id}
                  className="flex flex-wrap items-start gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
                      {client.name}
                      <Badge tone={statusTone[client.status]}>
                        {partnerStatusNames[client.status]}
                      </Badge>
                    </p>
                    <p className="mt-1 text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
                      Client id: <code>{client.clientId}</code>
                    </p>
                    <p className="text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
                      Returns to {client.redirectUris.join(', ')}
                    </p>
                    <ul className="mt-1 list-disc pl-5 text-[0.9375rem] text-muted">
                      {scopeText(client.scopes).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  {client.status === 'stopped' ? null : (
                    <StopItem kind="client" partnerId={id} id={client.id} name={client.name} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {isActive ? <AddApplication partnerId={id} /> : null}
        </Section>
        <Section
          id="webhooks"
          title="Webhooks"
          intro="We send a signed message when a referral of your partner changes. It has no personal data."
        >
          {partner.webhooks.length === 0 ? (
            <p className="mb-5 text-muted">You have no webhooks.</p>
          ) : (
            <ul className="mb-5">
              {partner.webhooks.map((webhook) => (
                <li
                  key={webhook.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0"
                >
                  <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">{webhook.url}</p>
                  <Badge tone={statusTone[webhook.status]}>
                    {partnerStatusNames[webhook.status]}
                  </Badge>
                  {webhook.status === 'active' ? (
                    <StopItem kind="webhook" partnerId={id} id={webhook.id} name={webhook.url} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {isActive ? <AddWebhook partnerId={id} /> : null}
        </Section>
        {partner.mode === 'test' ? (
          <Section
            id="test-users"
            title="Test people"
            intro="Sign in as a test person in a different browser to give consent. The consent code of a test candidate is always 000000."
          >
            {isActive ? (
              <AddTestUser partnerId={id} />
            ) : (
              <p className="text-muted">You can add test people after the approval.</p>
            )}
          </Section>
        ) : (
          <Section
            id="earnings"
            title="Your share"
            intro="You get a part of our commission for each paid referral. The referrer pays nothing for it."
          >
            <p>
              Your share is <strong>{formatPercent(partner.shareBps)}</strong> of the commission.
            </p>
            {partner.earnings.map(({ currency, pending, earned }) => (
              <p key={currency} className="mt-2">
                {formatMoney(earned, currency)} earned, {formatMoney(pending, currency)} pending
              </p>
            ))}
            {partner.earnings.length === 0 ? (
              <p className="mt-2 text-muted">You have no earnings.</p>
            ) : null}
          </Section>
        )}
        {partner.mode === 'live' && isActive ? (
          <Section
            id="reports"
            title="Payment reports"
            intro="If you collect plan payments for us, send the list of each month. We compare it with our records."
          >
            {reports.length > 0 ? (
              <ul className="mb-5">
                {reports.map((report) => (
                  <li key={report.id} className="border-line border-b py-3 last:border-0">
                    {report.month}: {report.payments}{' '}
                    {report.payments === 1 ? 'payment' : 'payments'},{' '}
                    {formatMoney(report.total, report.currency)}
                    <span className="block text-muted">Sent on {formatDate(report.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {currency ? <SendReport partnerId={id} currency={currency} /> : null}
          </Section>
        ) : null}
        <Section
          id="connect"
          title="Connection data"
          intro="Use OAuth 2.1 with PKCE. The two servers have the same functions."
        >
          <dl className="grid gap-4">
            {[
              ['MCP server, version 2026-07-28', `${origin}/api/mcp`],
              ['REST API', `${origin}/api/partner/v1`],
              ['OpenAPI document', `${origin}/api/partner/openapi.json`],
              ['OAuth server', `${origin}/api/auth`],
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
          <Button asChild variant="outline" className="mt-5">
            <Link href={`/partner/${id}/activity`}>See calls and messages</Link>
          </Button>
        </Section>
      </Panel>
    </>
  );
}
