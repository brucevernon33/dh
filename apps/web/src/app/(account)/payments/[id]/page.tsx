import { Badge } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, PageHead, Panel } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDate, paymentKindNames, paymentStatusNames, statusTone } from '@/lib/text';
import { PrintButton } from './print-button';

export const metadata: Metadata = { title: 'Invoice' };

const CELL = 'border-line border-t py-3';

export default async function InvoicePage({ params }: PageProps<'/payments/[id]'>) {
  await requireMe();
  const invoice = await orNotFound((await serverApi()).payments.invoice((await params).id));
  const { amount, tax, refunded, currency } = invoice;
  const lines: [string, string][] = [
    [
      invoice.needTitle
        ? `${paymentKindNames[invoice.kind]}: ${invoice.needTitle}`
        : paymentKindNames[invoice.kind],
      formatMoney(amount - tax, currency),
    ],
    ['Tax', formatMoney(tax, currency)],
  ];
  return (
    <>
      <BackLink href="/payments">All payments</BackLink>
      <div className="-mt-6">
        <PageHead
          title={`Invoice ${invoice.number}`}
          intro={`Paid on ${formatDate(invoice.paidAt ?? invoice.createdAt)}`}
          action={<PrintButton />}
        />
      </div>
      <Panel>
        <div className="grid gap-8 px-5 py-6 sm:grid-cols-2 sm:px-8">
          <div>
            <h2 className="mb-1 text-muted">Seller</h2>
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">
              {invoice.seller ?? `The seller in ${invoice.countryName} did not give its data yet.`}
            </p>
          </div>
          <div className="[overflow-wrap:anywhere]">
            <h2 className="mb-1 text-muted">Buyer</h2>
            <p>{invoice.organisationName ?? invoice.buyerName}</p>
            {invoice.organisationName ? <p>Paid by {invoice.buyerName}</p> : null}
            {invoice.organisationTaxNumber ? (
              <p>Tax number: {invoice.organisationTaxNumber}</p>
            ) : null}
            <p>{invoice.countryName}</p>
          </div>
        </div>
        <div className="px-5 pb-6 sm:px-8">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th scope="col" className="py-3 font-medium text-muted">
                  Item
                </th>
                <th scope="col" className="py-3 text-right font-medium text-muted">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map(([label, value]) => (
                <tr key={label}>
                  <td className={`${CELL} pr-4 [overflow-wrap:anywhere]`}>{label}</td>
                  <td className={`${CELL} text-right tabular-nums`}>{value}</td>
                </tr>
              ))}
              <tr className="font-medium text-lg">
                <td className={CELL}>Total</td>
                <td className={`${CELL} text-right tabular-nums`}>
                  {formatMoney(amount, currency)}
                </td>
              </tr>
              {refunded > 0 ? (
                <tr>
                  <td className={CELL}>Refund to you</td>
                  <td className={`${CELL} text-right tabular-nums`}>
                    {formatMoney(refunded, currency)}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          <p className="mt-5 flex flex-wrap items-center gap-3">
            <Badge tone={statusTone[invoice.status]}>{paymentStatusNames[invoice.status]}</Badge>
            {invoice.kind === 'reward' ? (
              <span className="text-muted">
                The platform collects this reward for the referrer.
              </span>
            ) : null}
          </p>
        </div>
      </Panel>
    </>
  );
}
