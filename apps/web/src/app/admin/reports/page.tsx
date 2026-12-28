import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter, ItemTitle } from '@/components/case-list';
import { RemoveActions } from '@/components/moderation-actions';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import {
  countryName,
  decisionState,
  formatDate,
  itemTypeNames,
  reportReasonNames,
} from '@/lib/text';
import { DismissAction } from './dismiss-action';

export const metadata: Metadata = { title: 'Reports' };

export default async function ReportsPage({ searchParams }: PageProps<'/admin/reports'>) {
  const { me, refusal } = await adminGate('moderation.read');
  if (refusal) return refusal;
  const query = await searchParams;
  const status = one(query.status) === 'resolved' ? 'resolved' : 'open';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.reports.list({ status, cursor });
  return (
    <>
      <AdminHead
        title="Reports"
        intro="Hide the item, or dismiss the report. One decision closes all reports of an item."
      />
      <Filter
        path="/admin/reports"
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
          <EmptyState title={status === 'open' ? 'No open reports' : 'No decided reports'}>
            <p>A member reports a need, an opportunity, a review, a profile or an agent.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((report) => {
              const { type, itemId, countryCode } = report;
              const name = report.label ?? itemTypeNames[type].toLowerCase();
              const canHide = hasIn(me, 'moderation.hide', countryCode);
              return (
                <Case
                  key={report.id}
                  title={<ItemTitle type={type} itemId={itemId} label={report.label} />}
                  intro={`${itemTypeNames[type]}, ${countryName(countryCode)}, reported ${formatDate(report.createdAt)}`}
                  state={decisionState(report)}
                  facts={[
                    ['Reason', reportReasonNames[report.reason]],
                    ['Details', report.details],
                    ['Decision', report.decision],
                  ]}
                  actions={
                    status === 'open' ? (
                      <>
                        <RemoveActions
                          type={type}
                          id={itemId}
                          name={name}
                          canHide={canHide}
                          canDelete={hasIn(me, 'content.delete', countryCode)}
                        />
                        {canHide ? <DismissAction id={report.id} name={name} /> : null}
                      </>
                    ) : null
                  }
                />
              );
            })}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/reports"
        query={{ status: status === 'open' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
