import type { PayoutAccount, Reward } from '@dh/api/client';
import { Badge, Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MoneyList } from '@/components/money-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDate, payoutState, rewardStatusNames, statusTone } from '@/lib/text';
import { AccountButton } from './account-button';
import { PayoutButton } from './payout-button';

export const metadata: Metadata = { title: 'Earnings' };

const kindNames: Record<Reward['kind'], string> = {
  accepted: 'for the accepted referral',
  success: 'for the success',
};

const accountText: Record<PayoutAccount['status'], { title: string; line: string }> = {
  none: {
    title: 'Set up your payout account',
    line: 'The payment provider needs your bank data before a payout. You write them on its page. We do not see them.',
  },
  waiting: {
    title: 'Your payout account is not ready',
    line: 'The payment provider needs more data, or examines them. Open its page to see the state.',
  },
  unavailable: {
    title: 'Payouts are not possible in your country yet',
    line: 'The payment provider cannot pay persons in your country. Your rewards stay in your account.',
  },
  ready: { title: 'Your payout account is ready', line: 'You can ask for a payout.' },
};

export default async function EarningsPage({ searchParams }: PageProps<'/earnings'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data: totals }, { data: rewards, nextCursor }, { data: payouts }, { data: accounts }] =
    await Promise.all([
      api.earnings.get(),
      api.earnings.rewards({ cursor }),
      api.earnings.payouts({ limit: 10 }),
      api.earnings.payoutAccounts(),
    ]);
  return (
    <>
      <PageHead
        title="Earnings"
        intro="The platform holds each reward for 7 days after its condition is true. Then you can ask for a payout."
      />
      {accounts
        .filter(({ status }) => status !== 'ready')
        .map(({ provider, status }) => (
          <section
            key={provider}
            aria-label="Payout account"
            className="mb-5 grid justify-items-start gap-4 rounded-card border border-edge bg-surface p-5 shadow-lift sm:p-8"
          >
            <div>
              <h2 className="text-2xl leading-tight">{accountText[status].title}</h2>
              <p className="mt-2 max-w-[60ch]">{accountText[status].line}</p>
            </div>
            {status === 'unavailable' ? null : (
              <AccountButton provider={provider}>
                {status === 'none' ? 'Set up the account' : 'Continue at the provider'}
              </AccountButton>
            )}
          </section>
        ))}
      {totals.map((total) => (
        <section
          key={total.currency}
          aria-label={`Totals in ${total.currency}`}
          className="mb-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-5 rounded-card border border-edge bg-surface p-5 shadow-lift sm:p-8"
        >
          <dl className="flex flex-wrap gap-x-10 gap-y-4">
            {(
              [
                ['Available', total.available],
                ['Pending', total.pending],
                ['In examination', total.onHold],
                ['Payouts', total.paid],
              ] as const
            )
              .filter(([label, amount]) => amount > 0 || label !== 'In examination')
              .map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="text-2xl leading-tight tabular-nums">
                    {formatMoney(amount, total.currency)}
                  </dd>
                </div>
              ))}
          </dl>
          {total.available > 0 ? (
            <PayoutButton
              currency={total.currency}
              amount={formatMoney(total.available, total.currency)}
            />
          ) : null}
        </section>
      ))}
      <h2 className="mt-10 mb-4 text-2xl leading-tight">Rewards</h2>
      <Panel>
        {rewards.length === 0 ? (
          <EmptyState
            title="You have no rewards"
            action={
              <Button asChild>
                <Link href="/needs">See open needs</Link>
              </Button>
            }
          >
            <p>You earn a reward when a requester accepts your referral or confirms its success.</p>
          </EmptyState>
        ) : (
          <MoneyList
            items={rewards.map((reward) => ({
              id: reward.id,
              title: reward.needTitle ?? 'A referral',
              href: `/referrals/${reward.referralId}`,
              detail: `${formatMoney(reward.amount, reward.currency)} ${kindNames[reward.kind]}, less ${formatMoney(reward.commission, reward.currency)} commission`,
              amount: formatMoney(reward.amount - reward.commission, reward.currency),
              badge: reward.onHold ? (
                <Badge tone="warn">In examination</Badge>
              ) : (
                <Badge tone={statusTone[reward.status]}>{rewardStatusNames[reward.status]}</Badge>
              ),
            }))}
          />
        )}
      </Panel>
      <Pager path="/earnings" query={{ cursor }} nextCursor={nextCursor} />
      {payouts.length > 0 ? (
        <>
          <h2 className="mt-10 mb-4 text-2xl leading-tight">Newest payouts</h2>
          <Panel>
            <MoneyList
              items={payouts.map((payout) => {
                const { name, tone } = payoutState(payout);
                return {
                  id: payout.id,
                  title: `Payout of ${formatDate(payout.createdAt)}`,
                  detail: payout.sentAt
                    ? `Sent on ${formatDate(payout.sentAt)}`
                    : 'We send it to the payment provider soon.',
                  amount: formatMoney(payout.amount, payout.currency),
                  badge: <Badge tone={tone}>{name}</Badge>,
                };
              })}
            />
          </Panel>
        </>
      ) : null}
    </>
  );
}
