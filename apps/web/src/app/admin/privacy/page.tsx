import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter } from '@/components/case-list';
import { DecisionDialog } from '@/components/decision-dialog';
import { one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import { countryName, decisionState, formatDate, privacyKindNames } from '@/lib/text';

export const metadata: Metadata = { title: 'Privacy requests' };

export default async function PrivacyPage({ searchParams }: PageProps<'/admin/privacy'>) {
  const { me, refusal } = await adminGate('privacy.manage');
  if (refusal) return refusal;
  const query = await searchParams;
  const status = one(query.status) === 'resolved' ? 'resolved' : 'open';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.privacyRequests.list({
    status,
    cursor,
  });
  return (
    <>
      <AdminHead
        title="Privacy requests"
        intro="A person asks for a correction of their data, or for the deletion of their account."
      />
      <Filter
        path="/admin/privacy"
        name="status"
        label="Status"
        current={status}
        options={[
          ['open', 'Open'],
          ['resolved', 'Decided'],
        ]}
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title={status === 'open' ? 'No open requests' : 'No decided requests'}>
            <p>A person makes a request on the page “Your data”.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((request) => (
              <Case
                key={request.id}
                title={request.userName ?? 'Outside your countries'}
                intro={`${countryName(request.countryCode)}, ${formatDate(request.createdAt)}`}
                state={decisionState(request)}
                facts={[
                  ['Request', privacyKindNames[request.kind]],
                  ['Details', request.details],
                  ['Decision', request.decision],
                ]}
                actions={
                  request.status === 'open' && request.userId !== me.user.id ? (
                    <DecisionDialog
                      subject="privacy"
                      id={request.id}
                      label={`Decide the request of ${request.userName ?? 'this person'}`}
                      title="Decide the request"
                      description={
                        request.kind === 'delete'
                          ? 'An accepted request deletes the account now. A second superadmin then approves the erasure.'
                          : 'Correct the data first, then accept the request.'
                      }
                      accept={
                        request.kind === 'delete'
                          ? 'Accept: delete the account'
                          : 'Accept: the data is correct now'
                      }
                      refuse="Refuse the request"
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/privacy"
        query={{ status: status === 'open' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
