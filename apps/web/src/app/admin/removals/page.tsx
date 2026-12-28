import type { AdminRemoval } from '@dh/api/client';
import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter, ItemTitle } from '@/components/case-list';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import {
  countryName,
  erasureReasonNames,
  formatDate,
  itemTypeNames,
  removalKindNames,
} from '@/lib/text';
import { RemovalActions } from './removal-actions';

export const metadata: Metadata = { title: 'Removals' };

const erasureText = ({ erasureReason, isErasureApproved, erasedAt }: AdminRemoval) =>
  erasedAt
    ? `Complete, ${formatDate(erasedAt)}`
    : erasureReason
      ? `${erasureReasonNames[erasureReason]}. ${isErasureApproved ? 'Approved' : 'Waits for a second superadmin'}.`
      : null;

export default async function RemovalsPage({ searchParams }: PageProps<'/admin/removals'>) {
  const { me, refusal } = await adminGate('moderation.read');
  if (refusal) return refusal;
  const query = await searchParams;
  const kind = one(query.kind) === 'deleted' ? 'deleted' : 'hidden';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.removals.list({ kind, cursor });
  return (
    <>
      <AdminHead
        title="Removals"
        intro="You can restore an item until its erasure. An erasure is permanent."
      />
      <Filter
        path="/admin/removals"
        name="kind"
        label="Kind"
        current={kind}
        options={[
          ['hidden', 'Hidden'],
          ['deleted', 'Deleted'],
        ]}
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title={kind === 'hidden' ? 'No hidden items' : 'No deleted items'}>
            <p>Hide or delete an item on the page of the reports.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((removal) => (
              <Case
                key={removal.id}
                title={
                  <ItemTitle type={removal.type} itemId={removal.itemId} label={removal.label} />
                }
                intro={`${itemTypeNames[removal.type]}, ${countryName(removal.countryCode)}, ${formatDate(removal.createdAt)}`}
                state={
                  removal.erasedAt
                    ? { name: 'Erased', tone: 'danger' }
                    : { name: removalKindNames[removal.kind], tone: 'warn' }
                }
                facts={[
                  ['Reason', removal.reason],
                  ['Erasure', erasureText(removal)],
                ]}
                actions={
                  removal.erasedAt ? null : (
                    <RemovalActions
                      removal={{
                        id: removal.id,
                        kind: removal.kind,
                        erasureReason: removal.erasureReason,
                        isErasureApproved: removal.isErasureApproved,
                        requestedByMe: removal.requestedByMe,
                      }}
                      name={removal.label ?? itemTypeNames[removal.type].toLowerCase()}
                      canHide={hasIn(me, 'moderation.hide', removal.countryCode)}
                      canDelete={hasIn(me, 'content.delete', removal.countryCode)}
                    />
                  )
                }
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/removals"
        query={{ kind: kind === 'hidden' ? undefined : kind, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
