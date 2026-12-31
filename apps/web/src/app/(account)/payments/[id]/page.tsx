import type { Metadata } from 'next';
import { InvoiceView } from '@/components/invoice-view';
import { orNotFound, requireMe, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: 'Invoice' };

export default async function InvoicePage({ params }: PageProps<'/payments/[id]'>) {
  await requireMe();
  const invoice = await orNotFound((await serverApi()).payments.invoice((await params).id));
  return (
    <InvoiceView
      invoice={invoice}
      back={{ href: '/payments', label: 'All payments' }}
      refundLabel="Refund to you"
    />
  );
}
