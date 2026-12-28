import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MoneyList } from '@/components/money-list';
import { PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDate, paymentKindNames, paymentStatusNames, statusTone } from '@/lib/text';

export const metadata: Metadata = { title: 'Payments' };

export default async function PaymentsPage({ searchParams }: PageProps<'/payments'>) {
  await requireMe();
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).payments.list({ cursor });
  return (
    <>
      <PageHead
        title="Payments"
        intro="Your plans, promotions, the limits of your agents, the rewards that you paid, and the refunds."
      />
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="You have no payments">
            <p>A payment for a plan or a referral comes here.</p>
          </EmptyState>
        ) : (
          <MoneyList
            items={data.map((payment) => ({
              id: payment.id,
              title: payment.needTitle ?? paymentKindNames[payment.kind],
              href: payment.referralId
                ? `/referrals/${payment.referralId}`
                : payment.kind === 'promotion'
                  ? '/promotions'
                  : payment.kind === 'agent_budget'
                    ? '/agents'
                    : '/plan',
              detail: [
                formatDate(payment.paidAt ?? payment.createdAt),
                payment.tax > 0
                  ? `includes ${formatMoney(payment.tax, payment.currency)} tax`
                  : null,
                payment.refunded > 0
                  ? `${formatMoney(payment.refunded, payment.currency)} went back to you`
                  : null,
              ]
                .filter(Boolean)
                .join(', '),
              amount: formatMoney(payment.amount, payment.currency),
              badge: (
                <>
                  <Badge tone={statusTone[payment.status]}>
                    {paymentStatusNames[payment.status]}
                  </Badge>
                  <Link href={`/payments/${payment.id}`} className="text-link">
                    Invoice
                    <span className="sr-only">
                      {' '}
                      of {formatDate(payment.paidAt ?? payment.createdAt)}
                    </span>
                  </Link>
                </>
              ),
            }))}
          />
        )}
      </Panel>
      <Pager path="/payments" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
