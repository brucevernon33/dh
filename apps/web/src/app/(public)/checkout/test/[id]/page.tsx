import { Badge, Button, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicPage } from '@/components/public-chrome';
import { orNotFound, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { PayForm } from './pay-form';

export const metadata: Metadata = { title: 'Test payment', robots: { index: false } };

const titles = {
  plan: 'Yearly plan',
  reward: 'Reward for a referral',
  promotion: 'Sponsored position',
  agent_budget: 'Spending limits of an agent',
};

/** Takes the place of the payment page of a real provider. The API refuses it in production. */
export default async function TestCheckoutPage({ params }: PageProps<'/checkout/test/[id]'>) {
  const payment = await orNotFound((await serverApi()).testCheckout.get((await params).id));
  const isOpen = payment.status === 'pending' || payment.status === 'failed';
  const back = payment.referralId
    ? `/referrals/${payment.referralId}`
    : payment.kind === 'promotion'
      ? '/promotions'
      : payment.kind === 'agent_budget'
        ? '/agents'
        : '/plan';
  return (
    <PublicPage calm>
      <div className="shell pt-10 sm:pt-16">
        <div className="mx-auto max-w-xl rounded-card border border-edge bg-surface p-6 shadow-lift sm:p-10">
          <Badge tone="warn">Test payment</Badge>
          <h1 className="mt-4 text-[2.125rem] leading-[1.08]">{titles[payment.kind]}</h1>
          <p className="mt-3 text-[2.125rem] leading-tight tracking-display">
            {formatMoney(payment.amount, payment.currency)}
          </p>
          {payment.tax > 0 ? (
            <p className="text-muted">
              This includes {formatMoney(payment.tax, payment.currency)} tax.
            </p>
          ) : null}
          <p className="mt-4 mb-6">This page moves no money. Do not enter card data.</p>
          {isOpen ? (
            <PayForm id={payment.id} hasFailed={payment.status === 'failed'} />
          ) : (
            <Notice
              tone={payment.status === 'paid' ? 'ok' : 'warn'}
              title={
                payment.status === 'paid'
                  ? 'The payment is complete'
                  : payment.status === 'refunded'
                    ? 'We give the money back'
                    : 'This payment is closed'
              }
            />
          )}
          <Button asChild variant={isOpen ? 'quiet' : 'primary'} className="mt-4">
            <Link href={back}>{isOpen ? 'Go back without a payment' : 'Continue'}</Link>
          </Button>
        </div>
      </div>
    </PublicPage>
  );
}
