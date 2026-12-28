import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NeedTabs } from '@/components/need-list';
import { PageHead, Panel } from '@/components/page-head';
import { hrefWith } from '@/components/pager';
import { requireMe, searchData, serverApi } from '@/lib/api';
import { filterText, toQuery } from '@/lib/search';
import { SearchActions } from './search-actions';

export const metadata: Metadata = { title: 'Saved searches' };

export default async function SearchesPage() {
  await requireMe();
  const api = await serverApi();
  const [{ data: searches }, search] = await Promise.all([api.searches.list(), searchData()]);
  return (
    <>
      <PageHead
        title="Saved searches"
        intro="We send an email when a new need agrees with a search. You get a maximum of 10 of these emails in one day."
      />
      <NeedTabs />
      <Panel>
        {searches.length === 0 ? (
          <EmptyState
            title="You have no saved searches"
            action={
              <Button asChild>
                <Link href="/needs">Search needs</Link>
              </Button>
            }
          >
            <p>Set the filters on the page of the needs, then select “Save this search”.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {searches.map(({ id, name, filters, alerts }) => (
              <li
                key={id}
                className="flex flex-wrap items-center gap-x-6 gap-y-3 border-line border-t py-5 first:border-0"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <Link
                    href={hrefWith('/needs', toQuery(filters, search))}
                    className="text-2xl leading-tight tracking-display underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                  >
                    {name}
                  </Link>
                  <p className="mt-1 text-muted [overflow-wrap:anywhere]">
                    {filterText(filters, search)}
                  </p>
                </div>
                <Badge tone={alerts ? 'ok' : 'neutral'}>
                  {alerts ? 'Emails on' : 'Emails off'}
                </Badge>
                <SearchActions id={id} name={name} alerts={alerts} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
