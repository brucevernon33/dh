import { Badge, EmptyState, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { RemoveActions } from '@/components/moderation-actions';
import { opportunityTone } from '@/components/opportunity-list';
import { BackLink, Facts, PageHead, Panel } from '@/components/page-head';
import { ReportButton } from '@/components/report-button';
import { hasIn } from '@/lib/access';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { countryName, formatLastDay, opportunityStatusNames } from '@/lib/text';
import { AnswerRequest, AskForOpportunity, StopOpportunity } from './opportunity-actions';

export const metadata: Metadata = { title: 'Opportunity' };

const requestNames = { waiting: 'Waiting', accepted: 'Accepted', refused: 'Refused' };

export default async function OpportunityPage({ params }: PageProps<'/opportunities/[id]'>) {
  const me = await requireMe();
  const api = await serverApi();
  const item = await orNotFound(api.opportunities.get((await params).id));
  const needs = item.permissions.request ? (await api.opportunities.openNeeds()).data : [];
  const asked = new Set(item.requests.map(({ needId }) => needId));
  const free = needs.filter(({ id }) => !asked.has(id));
  return (
    <>
      <BackLink href={item.isAuthor ? '/opportunities/mine' : '/opportunities'}>
        {item.isAuthor ? 'Your opportunities' : 'Opportunities'}
      </BackLink>
      <div className="-mt-6">
        <PageHead
          title={item.title}
          intro={`From ${item.author.name}`}
          action={
            <Badge tone={opportunityTone[item.status]}>{opportunityStatusNames[item.status]}</Badge>
          }
        />
      </div>
      {item.isHidden ? (
        <Notice tone="warn" title="A moderator hid this opportunity" className="mb-5">
          Other members do not see it.
        </Notice>
      ) : null}
      {item.isAuthor && item.status === 'waiting' ? (
        <Notice tone="neutral" title="We asked the person for consent" className="mb-5">
          The opportunity becomes public after the person agrees. We delete the data after 14 days
          without an answer.
        </Notice>
      ) : null}
      {item.isAuthor && item.stoppedBy === 'candidate' ? (
        <Notice tone="neutral" title="The person did not agree" className="mb-5">
          We deleted the name and the email address of the person.
        </Notice>
      ) : null}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {item.permissions.stop ? <StopOpportunity id={item.id} /> : null}
        {item.isAuthor || item.isHidden ? null : (
          <>
            <ReportButton type="opportunity" id={item.id} name="this opportunity" />
            <RemoveActions
              type="opportunity"
              id={item.id}
              name="this opportunity"
              canHide={hasIn(me, 'moderation.hide', item.countryCode)}
              canDelete={hasIn(me, 'content.delete', item.countryCode)}
            />
          </>
        )}
      </div>
      <Panel>
        <Facts
          items={[
            ['Description', item.description],
            ['Category', item.category],
            ['Place', [item.city, countryName(item.countryCode)].filter(Boolean).join(', ')],
            [
              'Person',
              item.namesPerson
                ? 'About one person. You get the contact data after the person agrees to your need.'
                : 'Not about one person',
            ],
            ['Last day', formatLastDay(item.endsAt)],
          ]}
        />
      </Panel>
      {item.isAuthor || item.permissions.request || item.requests.length > 0 ? (
        <section aria-labelledby="requests" className="mt-14">
          <h2 id="requests" className="mb-5 text-[clamp(1.75rem,3.2vw,2.5rem)] leading-tight">
            {item.isAuthor ? 'Requests' : 'Ask for this opportunity'}
          </h2>
          <Panel>
            {item.requests.length > 0 ? (
              <ul className="mb-5">
                {item.requests.map((request) => (
                  <li
                    key={request.id}
                    className="flex flex-wrap items-center gap-3 border-line border-b py-4 last:border-0"
                  >
                    <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                      <Link href={`/needs/${request.needId}`} className="text-link">
                        {request.needTitle ?? 'A need that you cannot see'}
                      </Link>
                    </p>
                    <Badge tone={request.status === 'accepted' ? 'ok' : 'neutral'}>
                      {requestNames[request.status]}
                    </Badge>
                    {item.isAuthor && request.status === 'waiting' ? (
                      <AnswerRequest
                        id={item.id}
                        requestId={request.id}
                        need={request.needTitle ?? 'a need that you cannot see'}
                        namesPerson={item.namesPerson}
                      />
                    ) : null}
                    {item.isAuthor && request.referralId ? (
                      <Link href={`/referrals/${request.referralId}`} className="text-link">
                        Open the referral
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {item.isAuthor ? (
              item.requests.length === 0 ? (
                <EmptyState as="h3" title="No requests yet">
                  <p>You get an email when a requester asks for this opportunity.</p>
                </EmptyState>
              ) : null
            ) : item.permissions.request && free.length > 0 ? (
              <AskForOpportunity id={item.id} needs={free} />
            ) : item.requests.length === 0 ? (
              <p>
                You need a published need with a reward.{' '}
                <Link href="/needs/new" className="text-link">
                  Post a need
                </Link>
              </p>
            ) : null}
          </Panel>
        </section>
      ) : null}
    </>
  );
}
