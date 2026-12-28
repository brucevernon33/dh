import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter } from '@/components/case-list';
import { DecisionDialog } from '@/components/decision-dialog';
import { one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import { countryName, formatDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Country checks' };

const foundName = (code: string) => (code === 'ZZ' ? 'A different country' : countryName(code));

export default async function CountryChecksPage({
  searchParams,
}: PageProps<'/admin/country-checks'>) {
  const { me, refusal } = await adminGate('sign_ups.manage');
  if (refusal) return refusal;
  const query = await searchParams;
  const status = one(query.status) === 'resolved' ? 'resolved' : 'open';
  const cursor = one(query.cursor);
  const { data, nextCursor } = await (await serverApi()).admin.countryChecks.list({
    status,
    cursor,
  });
  return (
    <>
      <AdminHead
        title="Country checks"
        intro="These users have a phone number or a payment method of a different country. The country sets the price of the plan."
      />
      <Filter
        path="/admin/country-checks"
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
          <EmptyState title={status === 'open' ? 'No open checks' : 'No decided checks'}>
            <p>Most users have one country.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((item) => (
              <Case
                key={item.id}
                title={item.userName ?? 'Outside your countries'}
                intro={formatDate(item.createdAt)}
                state={
                  item.decision === null
                    ? { name: 'Open', tone: 'warn' }
                    : { name: item.decision === 'move' ? 'Moved' : 'Not changed', tone: 'neutral' }
                }
                facts={[
                  ['Country of the account', countryName(item.countryCode)],
                  [
                    item.source === 'phone'
                      ? 'Country of the phone number'
                      : 'Country of the payment method',
                    foundName(item.foundCountry),
                  ],
                  ['Reason of the decision', item.reason],
                ]}
                actions={
                  item.decision === null && item.userId !== me.user.id ? (
                    <DecisionDialog
                      subject="countryCheck"
                      id={item.id}
                      label={`Decide the country of ${item.userName ?? 'this user'}`}
                      title={`Decide the country of ${item.userName ?? 'this user'}`}
                      description="A move changes the price at the next renewal. The plan that is paid stays."
                      accept={item.canMove ? `Move to ${foundName(item.foundCountry)}` : null}
                      refuse={`Keep ${countryName(item.countryCode)}`}
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/country-checks"
        query={{ status: status === 'open' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
