import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NeedList, NeedTabs } from '@/components/need-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { SponsoredNeeds } from '@/components/sponsored-needs';
import { requireMe, searchData, serverApi } from '@/lib/api';
import { filterText, readFilters, toQuery } from '@/lib/search';
import { FilterForm } from './filter-form';
import { AskForm, SaveSearch } from './search-tools';

export const metadata: Metadata = { title: 'Needs' };

export default async function NeedsPage({ searchParams }: PageProps<'/needs'>) {
  await requireMe();
  const values = await searchParams;
  const api = await serverApi();
  const [search, assistant] = await Promise.all([searchData(), api.assistant.status()]);
  const filters = readFilters(values, search);
  const query = toQuery(filters, search);
  const cursor = one(values.cursor);
  // A city can have its own sponsored positions (rule 13.3).
  const place = cursor ? undefined : query.place;
  const [{ data, nextCursor }, sponsored] = await Promise.all([
    api.needs.list({ ...filters, cursor }),
    place ? api.promotions.current({ placeId: place }).then((result) => result.data) : [],
  ]);
  const isFiltered = Object.keys(filters).length > 0;

  return (
    <>
      <PageHead
        title="Needs"
        intro="Find a need that a person you know can fill. Refer the person and earn the reward."
        action={
          <Button asChild>
            <Link href="/needs/new">Post a need</Link>
          </Button>
        }
      />
      <NeedTabs />
      <p className="mb-5 text-muted">
        Do you know a person or a lead without a need?{' '}
        <Link href="/opportunities" className="text-link">
          See the opportunities
        </Link>
      </p>
      {assistant.data.available ? <AskForm data={search} /> : null}
      <FilterForm {...search} query={query} />
      {isFiltered ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted [overflow-wrap:anywhere]">{filterText(filters, search)}</p>
          <SaveSearch filters={filters} summary={filterText(filters, search)} />
        </div>
      ) : null}
      <SponsoredNeeds items={sponsored} />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title={isFiltered ? 'No need agrees with the filter' : 'No open needs yet'}>
            <p>
              {isFiltered
                ? 'Change the filter, or save the search to get an email for a new need.'
                : 'Post the first need here.'}
            </p>
          </EmptyState>
        ) : (
          <NeedList needs={data} />
        )}
      </Panel>
      <Pager path="/needs" query={{ ...query, cursor }} nextCursor={nextCursor} />
    </>
  );
}
