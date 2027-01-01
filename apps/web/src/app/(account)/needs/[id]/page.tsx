import { Badge, EmptyState, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { RemoveActions } from '@/components/moderation-actions';
import { OpportunityList } from '@/components/opportunity-list';
import { BackLink, Facts, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { ReferralList } from '@/components/referral-list';
import { ReportButton } from '@/components/report-button';
import { hasIn } from '@/lib/access';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { rewardText } from '@/lib/money';
import {
  formatLastDay,
  needStatusNames,
  needTypeNames,
  placeText,
  scoreText,
  starsText,
  statusTone,
} from '@/lib/text';
import { NeedActions } from './need-actions';

export const metadata: Metadata = { title: 'Need' };

export default async function NeedPage({ params, searchParams }: PageProps<'/needs/[id]'>) {
  const me = await requireMe();
  const api = await serverApi();
  const need = await orNotFound(api.needs.get((await params).id));
  const cursor = one((await searchParams).cursor);
  const [referrals, related] = need.isRequester
    ? await Promise.all([
        api.needs.referrals(need.id, { cursor }),
        api.needs.opportunities(need.id).then(({ data }) => data),
      ])
    : [null, []];

  // The person can stop before a second post for the same need.
  const similar = need.permissions.submit ? (await api.needs.similar(need.id)).data : [];

  return (
    <>
      <BackLink href={need.isRequester ? '/needs/mine' : '/needs'}>
        {need.isRequester ? 'Your needs' : 'Open needs'}
      </BackLink>
      <div className="-mt-6">
        <PageHead
          title={need.title}
          intro={rewardText(need)}
          action={<Badge tone={statusTone[need.status]}>{needStatusNames[need.status]}</Badge>}
        />
      </div>
      {need.isHidden ? (
        <Notice tone="warn" title="A moderator hid this need" className="mb-5">
          Other members do not see it.{' '}
          {need.isRequester ? (
            <Link href="/moderation" className="underline underline-offset-4">
              Read the reason or appeal
            </Link>
          ) : null}
        </Notice>
      ) : null}
      {need.returnReason && need.status === 'draft' ? (
        <Notice tone="warn" title="An approver returned this need" className="mb-5">
          {need.returnReason}
        </Notice>
      ) : null}
      {similar.length > 0 ? (
        <Notice tone="warn" title="Some public needs are almost the same" className="mb-5">
          <ul>
            {similar.map(({ id, title }) => (
              <li key={id}>
                <Link href={`/needs/${id}`} className="underline underline-offset-4">
                  {title}
                </Link>
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <NeedActions
          need={{
            id: need.id,
            organisationId: need.organisationId,
            permissions: need.permissions,
          }}
        />
        {need.isRequester || need.isHidden ? null : (
          <>
            <ReportButton type="need" id={need.id} name="this need" />
            <RemoveActions
              type="need"
              id={need.id}
              name="this need"
              canHide={hasIn(me, 'moderation.hide', need.countryCode)}
              canDelete={hasIn(me, 'content.delete', need.countryCode)}
            />
          </>
        )}
      </div>
      <Panel>
        <Facts
          items={[
            ['Description', need.description],
            ['Success condition', need.successConditions],
            [
              'Requester',
              <>
                <Link
                  href={`/profiles/${need.requester.kind}/${need.requester.id}`}
                  className="text-link"
                >
                  {need.requesterName}
                </Link>
                <span className="block text-base text-muted">
                  {scoreText(need.requester.score)}, {starsText(need.requester.score)}
                </span>
              </>,
            ],
            ['Type', `${needTypeNames[need.type]}, ${need.category}`],
            ['Place', placeText(need)],
            ['Last day', formatLastDay(need.endsAt)],
            ['Protection period', `${need.protectionDays} days for the first referrer`],
          ]}
        />
      </Panel>
      {referrals && need.status !== 'draft' ? (
        <section aria-labelledby="referrals" className="mt-14">
          <h2 id="referrals" className="mb-5 text-[clamp(1.75rem,3.2vw,2.5rem)] leading-tight">
            Referrals
          </h2>
          <Panel>
            {referrals.data.length === 0 ? (
              <EmptyState as="h3" title="No referrals yet">
                <p>
                  A new referral shows here without a name. You see the name after the person gives
                  consent and you accept the referral.
                </p>
              </EmptyState>
            ) : (
              <ReferralList referrals={referrals.data} />
            )}
          </Panel>
          <Pager path={`/needs/${need.id}`} query={{ cursor }} nextCursor={referrals.nextCursor} />
        </section>
      ) : null}
      {related.length > 0 ? (
        <section aria-labelledby="related" className="mt-14">
          <h2 id="related" className="mb-2 text-[clamp(1.75rem,3.2vw,2.5rem)] leading-tight">
            Related opportunities
          </h2>
          <p className="mb-5 text-muted">
            Referrers offer these persons and leads now. Ask for one with this need.
          </p>
          <Panel>
            <OpportunityList items={related} />
          </Panel>
        </section>
      ) : null}
    </>
  );
}
