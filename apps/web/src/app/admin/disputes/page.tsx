import type { Dispute } from '@dh/api/client';
import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { NavLink } from '@/components/nav-link';
import { hrefWith, one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { countryName, formatDate, partyNames, statusTone } from '@/lib/text';
import { DisputeAction } from './dispute-action';

export const metadata: Metadata = { title: 'Disputes' };

export default async function DisputesPage({ searchParams }: PageProps<'/admin/disputes'>) {
  const { me, refusal } = await adminGate('disputes.read');
  if (refusal) return refusal;
  const query = await searchParams;
  const status: Dispute['status'] = one(query.status) === 'resolved' ? 'resolved' : 'open';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.disputes.list({ status, cursor });

  return (
    <>
      <AdminHead title="Disputes" intro="Decide if the success condition of a need is true." />
      <nav aria-label="Status" className="-mx-1 mb-3 flex gap-1">
        <NavLink href="/admin/disputes" label="Open" current={status === 'open'} />
        <NavLink
          href={hrefWith('/admin/disputes', { status: 'resolved' })}
          label="Decided"
          current={status === 'resolved'}
        />
      </nav>
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title={status === 'open' ? 'No open disputes' : 'No decided disputes'}>
            <p>A referrer or a requester opens a dispute on the page of a referral.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((dispute) => (
              <li key={dispute.id} className="border-line border-t py-5 first:border-0">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-72">
                    <h2 className="font-medium text-lg tracking-normal [overflow-wrap:anywhere]">
                      {dispute.needTitle}
                    </h2>
                    <p className="text-muted">
                      {countryName(dispute.countryCode)}, opened {formatDate(dispute.createdAt)} by{' '}
                      {partyNames[dispute.openedAs].toLowerCase()}
                    </p>
                  </div>
                  {dispute.status === 'resolved' ? (
                    <Badge tone={statusTone.resolved}>
                      For {partyNames[dispute.decidedFor ?? 'system'].toLowerCase()}
                    </Badge>
                  ) : hasIn(me, 'disputes.resolve', dispute.countryCode) ? (
                    <DisputeAction
                      id={dispute.id}
                      needTitle={dispute.needTitle}
                      requesterName={dispute.requesterName}
                      referrerName={dispute.referrerName}
                    />
                  ) : null}
                </div>
                <dl className="mt-3 grid gap-x-8 gap-y-2 [overflow-wrap:anywhere] sm:grid-cols-2">
                  {[
                    ['Requester', dispute.requesterName],
                    ['Referrer', dispute.referrerName],
                    ['Success condition', dispute.successConditions],
                    ['Reason of the dispute', dispute.reason],
                    ['Reason of the rejection', dispute.rejectionReason],
                    ['Decision', dispute.decision],
                  ].map(([label, value]) =>
                    value ? (
                      <div key={label}>
                        <dt className="text-muted text-sm">{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ) : null,
                  )}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/disputes"
        query={{ status: status === 'open' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
