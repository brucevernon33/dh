import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MoneyList } from '@/components/money-list';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { one, Pager } from '@/components/pager';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { readsPayments } from '@/lib/organisation';
import { formatDate, paymentKindNames, paymentStatusNames, statusTone } from '@/lib/text';

export const metadata: Metadata = { title: 'Payments of the organisation' };

export default async function OrganisationPaymentsPage({
  params,
  searchParams,
}: PageProps<'/organisations/[id]/payments'>) {
  await requireMe();
  const { id } = await params;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const organisation = await orNotFound(api.organisations.get(id));
  readsPayments(organisation);
  const { data, nextCursor } = await api.organisations.payments(id, { cursor });
  const path = `/organisations/${id}/payments`;
  return (
    <>
      <BackLink href={`/organisations/${id}`}>{organisation.name}</BackLink>
      <div className="-mt-6">
        <PageHead
          title="Payments of the organisation"
          intro="The rewards, promotions and agent limits that the members paid for the organisation."
        />
      </div>
      <Panel>
        {data.length === 0 ? (
          <EmptyState title="The organisation has no payments">
            <p>A payment of a member for the organisation comes here.</p>
          </EmptyState>
        ) : (
          <MoneyList
            items={data.map((payment) => {
              const date = formatDate(payment.paidAt ?? payment.createdAt);
              const money = (amount: number) => formatMoney(amount, payment.currency);
              return {
                id: payment.id,
                title: payment.needTitle ?? paymentKindNames[payment.kind],
                detail: [
                  `Paid by ${payment.buyerName}`,
                  date,
                  payment.tax > 0 ? `includes ${money(payment.tax)} tax` : null,
                  payment.refunded > 0 ? `${money(payment.refunded)} went back to the buyer` : null,
                ]
                  .filter(Boolean)
                  .join(', '),
                amount: money(payment.amount),
                badge: (
                  <>
                    <Badge tone={statusTone[payment.status]}>
                      {paymentStatusNames[payment.status]}
                    </Badge>
                    <Link href={`${path}/${payment.id}`} className="text-link">
                      Invoice
                      <span className="sr-only"> of {date}</span>
                    </Link>
                  </>
                ),
              };
            })}
          />
        )}
      </Panel>
      <Pager path={path} query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
