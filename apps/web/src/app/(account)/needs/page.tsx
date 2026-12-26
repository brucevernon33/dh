import { NEED_TYPES, type NeedType } from '@dh/api/client';
import { Button, EmptyState, Field, Select } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NeedList, NeedTabs } from '@/components/need-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { needTypeNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Needs' };

export default async function NeedsPage({ searchParams }: PageProps<'/needs'>) {
  await requireMe();
  const query = await searchParams;
  const api = await serverApi();
  const countries = (await api.countries()).data;
  // An incorrect value in the address is the same as no filter.
  const type = NEED_TYPES.find((item) => item === one(query.type)) as NeedType | undefined;
  const country = countries.find((item) => item.code === one(query.country))?.code;
  const remote = one(query.remote) === 'true' ? true : undefined;
  const cursor = one(query.cursor);
  const { data, nextCursor } = await api.needs.list({ type, country, remote, cursor });
  const isFiltered = Boolean(type || country || remote);
  const add = (
    <Button asChild>
      <Link href="/needs/new">Post a need</Link>
    </Button>
  );

  return (
    <>
      <PageHead
        title="Needs"
        intro="Find a need that a person you know can fill. Refer the person and earn the reward."
        action={add}
      />
      <NeedTabs />
      <form className="mb-4 flex flex-wrap items-end gap-3" aria-label="Filter">
        <Field label="Type" className="min-w-36 flex-1 sm:flex-none">
          <Select name="type" defaultValue={type ?? ''}>
            <option value="">All types</option>
            {NEED_TYPES.map((item) => (
              <option key={item} value={item}>
                {needTypeNames[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Country" className="min-w-36 flex-1 sm:flex-none">
          <Select name="country" defaultValue={country ?? ''}>
            <option value="">All countries</option>
            {countries.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Place" className="min-w-36 flex-1 sm:flex-none">
          <Select name="remote" defaultValue={remote ? 'true' : ''}>
            <option value="">All places</option>
            <option value="true">Remote is possible</option>
          </Select>
        </Field>
        <Button type="submit" variant="outline" className="min-h-12">
          Apply
        </Button>
      </form>
      <Panel>
        {data.length === 0 ? (
          <EmptyState title={isFiltered ? 'No need agrees with the filter' : 'No open needs yet'}>
            <p>
              {isFiltered ? 'Change the filter to see more needs.' : 'Post the first need here.'}
            </p>
          </EmptyState>
        ) : (
          <NeedList needs={data} />
        )}
      </Panel>
      <Pager
        path="/needs"
        query={{ type, country, remote: remote ? 'true' : undefined, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
