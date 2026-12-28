import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case } from '@/components/case-list';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { countryName, formatDate, paymentStatusNames } from '@/lib/text';
import { ReleaseReward } from './release-reward';

export const metadata: Metadata = { title: 'Rewards on hold' };

export default async function RewardsPage({ searchParams }: PageProps<'/admin/rewards'>) {
  const { me, refusal } = await adminGate('payments.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).admin.rewards.held({ cursor });
  return (
    <>
      <AdminHead
        title="Rewards on hold"
        intro="A reward waits here after a payment reversal, or if both persons use one network."
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No rewards on hold">
            <p>The other rewards continue automatically.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((reward) => {
              const userName = reward.userName ?? 'a person outside your countries';
              return (
                <Case
                  key={reward.id}
                  title={reward.needTitle}
                  intro={`${countryName(reward.countryCode)}, ${formatDate(reward.createdAt)}`}
                  state={{ name: 'On hold', tone: 'warn' }}
                  facts={[
                    ['Referrer', reward.userName ?? 'Outside your countries'],
                    ['Amount', formatMoney(reward.amount, reward.currency)],
                    ['Payment', paymentStatusNames[reward.paymentStatus]],
                  ]}
                  actions={
                    hasIn(me, 'payments.manage', reward.countryCode) ? (
                      <ReleaseReward id={reward.id} userName={userName} />
                    ) : null
                  }
                />
              );
            })}
          </ul>
        )}
      </DataPanel>
      <Pager path="/admin/rewards" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
