import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatTime, paymentKindNames, paymentStatusNames, statusTone } from '@/lib/text';
import { RefundAction } from './refund-action';

export const metadata: Metadata = { title: 'Payments' };

export default async function AdminPaymentsPage({ searchParams }: PageProps<'/admin/payments'>) {
  const { me, refusal } = await adminGate('payments.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).admin.payments.list({ cursor });
  return (
    <>
      <AdminHead title="Payments" intro="Plans and rewards that people paid. Times are in UTC." />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No payments">
            <p>A payment comes here when the provider confirms it.</p>
          </EmptyState>
        ) : (
          <Table label="Payments">
            <TableHead>
              <TableRow>
                <TableHeader>Person</TableHeader>
                <TableHeader>For</TableHeader>
                <TableHeader>Amount</TableHeader>
                <TableHeader>Refund</TableHeader>
                <TableHeader>Paid</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>
                  <span className="sr-only">Action</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell>
                    <span className="font-medium [overflow-wrap:anywhere]">
                      {payment.userName ?? 'Outside your countries'}
                    </span>
                  </TableCell>
                  <TableCell label="For">
                    {paymentKindNames[payment.kind]}, {payment.countryCode}
                  </TableCell>
                  <TableCell label="Amount">
                    {formatMoney(payment.amount, payment.currency)}
                  </TableCell>
                  <TableCell label="Refund">
                    {payment.refunded > 0
                      ? formatMoney(payment.refunded, payment.currency)
                      : 'None'}
                  </TableCell>
                  <TableCell label="Paid">
                    {payment.paidAt ? formatTime(payment.paidAt) : 'Not paid'}
                  </TableCell>
                  <TableCell label="Status">
                    <span>
                      <Badge tone={statusTone[payment.status]}>
                        {paymentStatusNames[payment.status]}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell className="lg:text-right">
                    {payment.status === 'paid' &&
                    hasIn(me, 'payments.manage', payment.countryCode) ? (
                      <RefundAction
                        id={payment.id}
                        kind={payment.kind}
                        userName={payment.userName ?? 'this person'}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager path="/admin/payments" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
