import { Badge } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, Facts, PageHead, Panel } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatDate, memberRoleNames, statusTone, verificationNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Organisation' };

export default async function OrganisationPage({ params }: PageProps<'/organisations/[id]'>) {
  await requireMe();
  const organisation = await orNotFound((await serverApi()).organisations.get((await params).id));
  const facts: [string, string][] = [
    ['Your role', memberRoleNames[organisation.memberRole]],
    ['Country', organisation.countryCode],
    ['Registration number', organisation.registrationNumber ?? 'Not given'],
    ['Tax number', organisation.taxNumber ?? 'Not given'],
    ['Added', formatDate(organisation.createdAt)],
  ];
  return (
    <>
      <BackLink href="/organisations">All organisations</BackLink>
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
        <Facts items={facts} />
      </Panel>
    </>
  );
}
