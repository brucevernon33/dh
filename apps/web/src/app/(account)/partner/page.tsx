import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { partnerModeNames, partnerStatusNames, statusTone } from '@/lib/text';

export const metadata: Metadata = { title: 'Partner access' };

export default async function PartnersPage() {
  await requireMe();
  const { data } = await (await serverApi()).partners.list();
  const add = (
    <Button asChild>
      <Link href="/partner/new">Ask for access</Link>
    </Button>
  );
  return (
    <>
      <PageHead
        title="Partner access"
        intro="Connect your product or your AI agent. It can post needs and refer people for a person who gives consent."
        action={data.length > 0 ? add : undefined}
      />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You are not a partner" action={add}>
            <p>Start with test access. It uses test people and moves no money.</p>
          </EmptyState>
        ) : (
          <ul className="px-5 sm:px-8">
            {data.map(({ id, name, website, mode, status }) => (
              <li key={id} className="border-line border-t first:border-0">
                <Link
                  href={`/partner/${id}`}
                  className="group flex flex-wrap items-center gap-x-6 gap-y-2 rounded-field py-5"
                >
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-2xl tracking-display group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
                      {name}
                    </span>
                    <span className="block truncate text-muted">{website}</span>
                  </span>
                  <span className="flex gap-2">
                    <Badge>{partnerModeNames[mode]}</Badge>
                    <Badge tone={statusTone[status]}>{partnerStatusNames[status]}</Badge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
