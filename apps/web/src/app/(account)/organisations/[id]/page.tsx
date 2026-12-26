import { ApiError } from '@dh/api/client';
import { Badge } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHead, Panel } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { formatDate, memberRoleNames, statusTone, verificationNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Organisation' };

async function load(id: string) {
  try {
    return (await (await serverApi()).organisations.get(id)).data;
  } catch (error) {
    // An incorrect id and an id of a different company look the same.
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }
}

export default async function OrganisationPage({ params }: PageProps<'/organisations/[id]'>) {
  await requireMe();
  const organisation = await load((await params).id);
  const facts: [string, string][] = [
    ['Your role', memberRoleNames[organisation.memberRole]],
    ['Country', organisation.countryCode],
    ['Registration number', organisation.registrationNumber ?? 'Not given'],
    ['Tax number', organisation.taxNumber ?? 'Not given'],
    ['Added', formatDate(organisation.createdAt)],
  ];
  return (
    <>
      <p className="mt-4">
        <Link href="/organisations" className="inline-flex min-h-11 items-center text-link">
          All organisations
        </Link>
      </p>
      <div className="-mt-6">
        <PageHead
          title={organisation.name}
          action={
            <Badge tone={statusTone[organisation.verificationStatus]}>
              {verificationNames[organisation.verificationStatus]}
            </Badge>
          }
        />
      </div>
      <Panel>
        <dl className="px-5 sm:px-8">
          {facts.map(([label, value]) => (
            <div
              key={label}
              className="grid gap-x-8 border-line border-t py-4 first:border-0 sm:grid-cols-[14rem_minmax(0,1fr)]"
            >
              <dt className="text-muted">{label}</dt>
              <dd className="text-lg [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </>
  );
}
