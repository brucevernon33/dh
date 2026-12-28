import {
  Badge,
  Button,
  Field,
  Input,
  Notice,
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
import { BackLink } from '@/components/page-head';
import { one } from '@/components/pager';
import { has } from '@/lib/access';
import { orNotFound, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/text';
import { RecordPayment } from './record-payment';

export const metadata: Metadata = { title: 'Partner payments' };

export default async function PartnerPaymentsPage({
  params,
  searchParams,
}: PageProps<'/admin/partners/[id]'>) {
  const { me, refusal } = await adminGate('payments.read');
  if (refusal) return refusal;
  const { id } = await params;
  const asked = one((await searchParams).month) ?? '';
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked)
    ? asked
    : new Date().toISOString().slice(0, 7);
  const result = await orNotFound((await serverApi()).admin.partners.compare(id, month));
  const { currency, differences } = result;
  const show = (amount: number | null) =>
    amount === null ? 'Missing' : formatMoney(amount, currency);
  return (
    <>
      <BackLink href="/admin/partners">All partners</BackLink>
      <AdminHead
        title={`Payments of ${result.partnerName}`}
        intro="The plan payments that this partner collected, compared with its report."
        action={
          has(me, 'payments.manage') ? <RecordPayment partnerId={id} currency={currency} /> : null
        }
      />
      <form action={`/admin/partners/${id}`} className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Month">
          <Input name="month" defaultValue={month} maxLength={7} inputMode="numeric" />
        </Field>
        <Button type="submit" variant="outline" className="min-h-12">
          Show month
        </Button>
      </form>
      {result.reportedAt ? null : (
        <Notice tone="warn" className="mb-5" title="No report">
          <p>The partner sent no report for this month.</p>
        </Notice>
      )}
      <DataPanel>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2 py-5">
          <p>In our records: {formatMoney(result.recorded, currency)}</p>
          <p>In the report: {formatMoney(result.reported, currency)}</p>
          <p>{result.equal} payments agree</p>
          <Badge tone={differences.length === 0 ? 'ok' : 'danger'}>
            {differences.length === 0 ? 'No differences' : `${differences.length} differences`}
          </Badge>
          {result.reportedAt ? (
            <p className="text-muted">Report of {formatDate(result.reportedAt)}</p>
          ) : null}
        </div>
        {differences.length > 0 ? (
          <Table label="Differences">
            <TableHead>
              <TableRow>
                <TableHeader>Reference</TableHeader>
                <TableHeader>In our records</TableHeader>
                <TableHeader>In the report</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {differences.map((line) => (
                <TableRow key={line.reference}>
                  <TableCell>{line.reference}</TableCell>
                  <TableCell label="In our records">{show(line.recorded)}</TableCell>
                  <TableCell label="In the report">{show(line.reported)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </DataPanel>
    </>
  );
}
