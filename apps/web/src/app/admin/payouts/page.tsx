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
import { formatTime, payoutState } from '@/lib/text';
import { HoldAction } from './hold-action';

export const metadata: Metadata = { title: 'Payouts' };

export default async function AdminPayoutsPage({ searchParams }: PageProps<'/admin/payouts'>) {
  const { me, refusal } = await adminGate('payments.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const { data, nextCursor } = await (await serverApi()).admin.payouts.list({ cursor });
  return (
    <>
      <AdminHead
        title="Payouts"
        intro="Hold a payout if you must examine it before the money goes out. Times are in UTC."
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No payouts">
            <p>A payout comes here when a referrer asks for the rewards.</p>
          </EmptyState>
        ) : (
          <Table label="Payouts">
            <TableHead>
              <TableRow>
                <TableHeader>Person</TableHeader>
                <TableHeader>Country</TableHeader>
                <TableHeader>Amount</TableHeader>
                <TableHeader>Asked</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>
                  <span className="sr-only">Action</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.map((payout) => {
                const { name, tone } = payoutState(payout);
                return (
                  <TableRow key={payout.id}>
                    <TableCell>
                      <span className="font-medium [overflow-wrap:anywhere]">
                        {payout.userName ?? 'Outside your countries'}
                      </span>
                    </TableCell>
                    <TableCell label="Country">{payout.countryCode}</TableCell>
                    <TableCell label="Amount">
                      {formatMoney(payout.amount, payout.currency)}
                    </TableCell>
                    <TableCell label="Asked">{formatTime(payout.createdAt)}</TableCell>
                    <TableCell label="Status">
                      <span>
                        <Badge tone={tone}>{name}</Badge>
                      </span>
                    </TableCell>
                    <TableCell className="lg:text-right">
                      {payout.status === 'pending' &&
                      hasIn(me, 'payments.manage', payout.countryCode) ? (
                        <HoldAction
                          id={payout.id}
                          onHold={payout.onHold}
                          userName={payout.userName ?? 'this person'}
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager path="/admin/payouts" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
