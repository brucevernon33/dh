import type { Subject } from '@dh/api/client';
import { Avatar, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Facts, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { ReportButton } from '@/components/report-button';
import { ReviewList } from '@/components/review-list';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { imageAddress, scoreText, starsText } from '@/lib/text';

export const metadata: Metadata = { title: 'Profile' };

export default async function ProfilePage({
  params,
  searchParams,
}: PageProps<'/profiles/[kind]/[id]'>) {
  const me = await requireMe();
  const { kind, id } = await params;
  if (kind !== 'person' && kind !== 'organisation') notFound();
  const subject: Subject = { kind, id };
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const profile = await orNotFound(api.profiles.get(subject));
  const { data, nextCursor } = await api.profiles.reviews(subject, { cursor });
  const { score } = profile;
  return (
    <>
      <PageHead
        title={
          <span className="flex flex-wrap items-center gap-4">
            <Avatar
              name={profile.name}
              src={imageAddress(profile.imageId)}
              className="size-16 text-xl"
            />
            {profile.name}
          </span>
        }
        intro={scoreText(score)}
        action={
          id === me.user.id ? null : (
            <ReportButton
              type={kind === 'person' ? 'user' : 'organisation'}
              id={id}
              name={profile.name}
            />
          )
        }
      />
      <Panel>
        <Facts
          items={[
            ['Kind', kind === 'person' ? 'Person' : 'Organisation'],
            ['Completed referrals', String(score.completed)],
            ['Successful referrals', String(score.successful)],
            ['Reviews', starsText(score)],
            [
              'Success score',
              score.score === null
                ? 'A profile shows its score after five completed referrals.'
                : 'The score uses the share of successful referrals. A small number of results gives a lower score.',
            ],
          ]}
        />
      </Panel>
      <section aria-labelledby="reviews" className="mt-14">
        <h2 id="reviews" className="mb-5 text-[clamp(1.75rem,3.2vw,2.5rem)] leading-tight">
          Reviews
        </h2>
        <Panel>
          {data.length === 0 ? (
            <EmptyState as="h3" title="No reviews yet">
              <p>Only the parties of a paid referral can write a review.</p>
            </EmptyState>
          ) : (
            <ReviewList reviews={data} />
          )}
        </Panel>
        <Pager path={`/profiles/${kind}/${id}`} query={{ cursor }} nextCursor={nextCursor} />
      </section>
    </>
  );
}
