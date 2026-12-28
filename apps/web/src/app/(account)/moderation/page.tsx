import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatDate, itemTypeNames, removalKindNames } from '@/lib/text';
import { AppealAction } from './appeal-action';

export const metadata: Metadata = { title: 'Moderation' };

export default async function ModerationPage({ searchParams }: PageProps<'/moderation'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data, nextCursor }, { data: warnings }] = await Promise.all([
    api.removals.list({ cursor }),
    api.warnings(),
  ]);
  return (
    <>
      <PageHead
        title="Moderation"
        intro="These are your warnings, and your items that a moderator hid or deleted. You can appeal one time for each item."
      />
      {warnings.length > 0 ? (
        <section aria-labelledby="warnings" className="mb-10">
          <h2 id="warnings" className="mb-4 text-3xl">
            Warnings
          </h2>
          <Panel>
            <ul className="px-5 sm:px-8">
              {warnings.map((warning) => (
                <li key={warning.id} className="border-line border-t py-5 first:border-0">
                  <p className="[overflow-wrap:anywhere]">{warning.reason}</p>
                  <p className="mt-1 text-muted">
                    {formatDate(warning.createdAt)}
                    {warning.isSerious ? '. You also lost the free action.' : ''}
                  </p>
                </li>
              ))}
            </ul>
          </Panel>
        </section>
      ) : null}
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="No removed items">
            <p>All your needs and reviews are available.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((removal) => (
              <li key={removal.id} className="border-line border-t py-5 first:border-0">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <h2 className="text-2xl leading-tight [overflow-wrap:anywhere]">
                      {removal.label ?? itemTypeNames[removal.type]}
                    </h2>
                    <p className="mt-1 text-muted">
                      {itemTypeNames[removal.type]}, {formatDate(removal.createdAt)}
                    </p>
                  </div>
                  <Badge tone="warn">{removalKindNames[removal.kind]}</Badge>
                </div>
                <p className="mt-3 [overflow-wrap:anywhere]">Reason: {removal.reason}</p>
                {removal.appealStatus === 'open' ? (
                  <p className="mt-2 text-muted">An administrator examines your appeal.</p>
                ) : removal.appealStatus === 'resolved' ? (
                  <p className="mt-2 [overflow-wrap:anywhere]">
                    Decision on your appeal: {removal.appealDecision}
                  </p>
                ) : (
                  <div className="mt-3">
                    <AppealAction
                      id={removal.id}
                      name={removal.label ?? itemTypeNames[removal.type].toLowerCase()}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Pager path="/moderation" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
