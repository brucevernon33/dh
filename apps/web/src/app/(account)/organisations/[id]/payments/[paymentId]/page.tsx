import type { Metadata } from 'next';
import { InvoiceView } from '@/components/invoice-view';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { readsPayments } from '@/lib/organisation';

export const metadata: Metadata = { title: 'Invoice' };

export default async function OrganisationInvoicePage({
  params,
}: PageProps<'/organisations/[id]/payments/[paymentId]'>) {
  await requireMe();
  const { id, paymentId } = await params;
  const api = await serverApi();
  readsPayments(await orNotFound(api.organisations.get(id)));
  const invoice = await orNotFound(api.organisations.invoice(id, paymentId));
  return (
    <InvoiceView
      invoice={invoice}
      back={{ href: `/organisations/${id}/payments`, label: 'Payments of the organisation' }}
      refundLabel="Refund to the buyer"
    />
  );
}
