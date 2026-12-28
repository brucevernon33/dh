import type { VerificationStatus } from '@dh/api/client';
import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter } from '@/components/case-list';
import { DecisionDialog } from '@/components/decision-dialog';
import { one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import { countryName, formatDate, statusTone, verificationNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Organisations' };

const STATUSES: VerificationStatus[] = ['pending', 'verified', 'rejected', 'unverified'];

export default async function AdminOrganisationsPage({
  searchParams,
}: PageProps<'/admin/organisations'>) {
  const { refusal } = await adminGate('organisations.verify');
  if (refusal) return refusal;
  const query = await searchParams;
  const status = STATUSES.find((value) => value === one(query.status)) ?? 'pending';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.organisations.list({
    status,
    cursor,
  });
  return (
    <>
      <AdminHead
        title="Organisations"
        intro="Compare the numbers with the public register of the country before you decide."
      />
      <Filter
        path="/admin/organisations"
        name="status"
        label="Status"
        current={status}
        options={STATUSES.map((value) => [value, verificationNames[value]])}
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No organisations in this list">
            <p>An owner asks for a check on the page of the organisation.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((organisation) => (
              <Case
                key={organisation.id}
                title={organisation.name}
                intro={`${countryName(organisation.countryCode)}, added ${formatDate(organisation.createdAt)}`}
                state={{
                  name: verificationNames[organisation.verificationStatus],
                  tone: statusTone[organisation.verificationStatus],
                }}
                facts={[
                  ['Registration number', organisation.registrationNumber],
                  ['Tax number', organisation.taxNumber],
                  ['Reason of the refusal', organisation.verificationReason],
                  [
                    'Decision',
                    organisation.isOwn ? 'A different administrator must decide.' : null,
                  ],
                ]}
                actions={
                  organisation.verificationStatus === 'pending' && !organisation.isOwn ? (
                    <DecisionDialog
                      subject="organisation"
                      id={organisation.id}
                      label={`Decide the check of ${organisation.name}`}
                      title={`Decide the check of ${organisation.name}`}
                      description="A verified organisation can have agents. Its owners get an email."
                      accept="Verify the organisation"
                      refuse="Refuse the check"
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/organisations"
        query={{ status: status === 'pending' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
