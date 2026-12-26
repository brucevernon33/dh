import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter, ItemTitle } from '@/components/case-list';
import { DecisionDialog } from '@/components/decision-dialog';
import { one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import {
  countryName,
  decisionState,
  formatDate,
  itemTypeNames,
  removalKindNames,
} from '@/lib/text';

export const metadata: Metadata = { title: 'Appeals' };

type Query = { status: 'open' | 'resolved'; cursor: string | undefined };

export default async function AppealsPage({ searchParams }: PageProps<'/admin/appeals'>) {
  const { refusal } = await adminGate('appeals.decide');
  if (refusal) return refusal;
  const params = await searchParams;
  const about = one(params.about) === 'reviews' ? 'reviews' : 'removals';
  const status = one(params.status) === 'resolved' ? 'resolved' : 'open';
  const query: Query = { status, cursor: one(params.cursor) };
  const { count, list, nextCursor } = await (about === 'reviews'
    ? reviewAppeals(query)
    : removalAppeals(query));
  const kept = { about: about === 'reviews' ? about : undefined };
  return (
    <>
      <AdminHead title="Appeals" intro="A different administrator must examine each removal." />
      <Filter
        path="/admin/appeals"
        name="about"
        label="Subject"
        current={about}
        options={[
          ['removals', 'Removed items'],
          ['reviews', 'Reviews'],
        ]}
      />
      <Filter
        path="/admin/appeals"
        name="status"
        label="Status"
        current={status}
        query={kept}
        options={[
          ['open', 'Open'],
          ['resolved', 'Decided'],
        ]}
      />
      <DataPanel>
        {count === 0 ? (
          <EmptyState title={status === 'open' ? 'No open appeals' : 'No decided appeals'}>
            <p>A person appeals against a removal, or against a review about them.</p>
          </EmptyState>
        ) : (
          <ul>{list}</ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/appeals"
        query={{
          ...kept,
          status: status === 'open' ? undefined : status,
          cursor: query.cursor,
        }}
        nextCursor={nextCursor}
      />
    </>
  );
}

async function removalAppeals(query: Query) {
  const { data, nextCursor } = await (await serverApi()).admin.appeals.list(query);
  const list = data.map((appeal) => (
    <Case
      key={appeal.id}
      title={<ItemTitle type={appeal.type} itemId={appeal.itemId} label={appeal.label} />}
      intro={`${itemTypeNames[appeal.type]}, ${countryName(appeal.countryCode)}, ${formatDate(appeal.createdAt)}`}
      state={decisionState(appeal)}
      facts={[
        ['Removal', `${removalKindNames[appeal.kind]}: ${appeal.removalReason}`],
        ['Appeal', appeal.reason],
        ['Decision', appeal.decision],
        [
          'Who decides',
          appeal.status === 'open' && !appeal.canDecide
            ? 'You removed this item. A different administrator must decide.'
            : null,
        ],
      ]}
      actions={
        appeal.canDecide ? (
          <DecisionDialog
            subject="appeal"
            id={appeal.id}
            label={`Decide the appeal about ${appeal.label ?? 'this item'}`}
            title="Decide the appeal"
            description="An accepted appeal restores the item. The decision is final."
            accept="Accept: restore the item"
            refuse="Refuse: the item stays removed"
          />
        ) : null
      }
    />
  ));
  return { count: data.length, list, nextCursor };
}

async function reviewAppeals(query: Query) {
  const { data, nextCursor } = await (await serverApi()).admin.reviewAppeals.list(query);
  const list = data.map((appeal) => (
    <Case
      key={appeal.id}
      title={`“${appeal.body}”`}
      intro={`${appeal.stars} of 5 stars, ${countryName(appeal.countryCode)}, ${formatDate(appeal.createdAt)}`}
      state={decisionState(appeal)}
      facts={[
        ['Appeal', appeal.reason],
        ['Reply', appeal.reply],
        ['Decision', appeal.decision],
      ]}
      actions={
        appeal.status === 'open' ? (
          <DecisionDialog
            subject="reviewAppeal"
            id={appeal.id}
            label="Decide the appeal against this review"
            title="Decide the appeal"
            description="An accepted appeal hides the review. Its author can appeal against that."
            accept="Accept: hide the review"
            refuse="Refuse: the review stays"
          />
        ) : null
      }
    />
  ));
  return { count: data.length, list, nextCursor };
}
