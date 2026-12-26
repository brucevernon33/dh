import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { memberRoleNames, statusTone, verificationNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Organisations' };

export default async function OrganisationsPage({ searchParams }: PageProps<'/organisations'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).organisations.list({ cursor });
  const add = (
    <Button asChild>
      <Link href="/organisations/new">Add organisation</Link>
    </Button>
  );

  return (
    <>
      <PageHead
        title="Organisations"
        intro="Act with the name of a company. Its records stay with it when a member goes."
        action={data.length > 0 ? add : undefined}
      />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You have no organisations" action={add}>
            <p>Add your company to post needs and pay rewards with its name.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map((organisation) => (
              <li key={organisation.id} className="border-line border-t first:border-0">
                <Link
                  href={`/organisations/${organisation.id}`}
                  className="group flex flex-wrap items-center gap-x-6 gap-y-2 rounded-field py-5"
                >
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-2xl tracking-display group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
                      {organisation.name}
                    </span>
                    <span className="text-muted">
                      {organisation.countryCode}, you are{' '}
                      {memberRoleNames[organisation.memberRole].toLowerCase()}
                    </span>
                  </span>
                  <Badge tone={statusTone[organisation.verificationStatus]}>
                    {verificationNames[organisation.verificationStatus]}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Pager path="/organisations" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
