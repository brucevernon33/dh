import type { Plan } from '@dh/api/client';
import { Badge, Button, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';
import { formatDate } from '@/lib/text';
import { CheckoutButton } from './checkout-button';
import { StopRenewal } from './stop-renewal';

export const metadata: Metadata = { title: 'Plan' };

const freeActionText: Record<Plan['freeAction'], string> = {
  available: 'You can publish one need or send one referral without a plan. You cannot do both.',
  used: 'You used your free action. A plan or a credit is necessary now.',
  off: 'Your country does not offer a free action now.',
};

export default async function PlanPage() {
  await requireMe();
  const api = await serverApi();
  const [{ data: plan }, { data: credits }] = await Promise.all([
    api.plan.get(),
    api.credits({ limit: 10 }),
  ]);
  const { price, endsAt, renewal } = plan;
  const hasPlan = plan.status !== 'none';
  return (
    <>
      <PageHead
        title="Your plan"
        intro="With a yearly plan, you can publish needs, send referrals and share links."
        action={
          <Badge tone={plan.status === 'active' ? 'ok' : 'warn'}>
            {plan.status === 'active' ? 'Active' : plan.status === 'grace' ? 'Ended' : 'No plan'}
          </Badge>
        }
      />
      {plan.status === 'grace' ? (
        <Notice tone="warn" title="Your plan ended" className="mb-5">
          You can use it for 3 more days after the end. Renew it now to continue.
        </Notice>
      ) : null}
      <Panel>
        <Section
          id="year"
          title={hasPlan ? 'Current year' : 'One year'}
          intro={
            renewal
              ? 'The plan renews automatically. We send you an email 30 days before the end.'
              : 'The plan does not renew automatically. We send you an email 30 days before the end.'
          }
        >
          {endsAt ? (
            <p className="mb-4 text-lg">
              {plan.status === 'grace' ? 'Ended' : 'Ends'} on {formatDate(endsAt)}
            </p>
          ) : null}
          {renewal && endsAt ? (
            <div className="mb-5 grid justify-items-start gap-3">
              <p>
                We charge a maximum of {formatMoney(renewal.maxAmount, renewal.currency)} one day
                before the end. If the price is higher then, we charge nothing and ask you first.
              </p>
              <StopRenewal endsAt={formatDate(endsAt)} />
            </div>
          ) : null}
          {price ? (
            <>
              <p className="text-2xl leading-tight">
                {formatMoney(price.total, price.currency)} for one year
              </p>
              <p className="mt-1 text-muted">
                {formatMoney(price.planPrice, price.currency)} and{' '}
                {formatMoney(price.tax, price.currency)} tax. The country of your account is{' '}
                {price.countryName}.
              </p>
              {plan.higherPrice ? (
                <p className="mt-3">
                  If you renew after {formatDate(plan.higherPrice.from)}, one year costs{' '}
                  {formatMoney(plan.higherPrice.total, price.currency)}.
                </p>
              ) : null}
              {plan.canPay ? (
                <CheckoutButton
                  renewal={
                    plan.canRenew && !renewal
                      ? `Renew my plan automatically each year. I permit a charge of a maximum of ${formatMoney(price.total, price.currency)} each year with this payment method. I can stop this at any time.`
                      : undefined
                  }
                >
                  {hasPlan ? 'Renew plan' : 'Buy plan'}
                </CheckoutButton>
              ) : (
                <p className="mt-3 text-muted">You can renew in the last 30 days.</p>
              )}
            </>
          ) : (
            <p>There is no plan for your country now.</p>
          )}
        </Section>
        {hasPlan ? null : (
          <Section id="free" title="Free action">
            <p className="text-lg">{freeActionText[plan.freeAction]}</p>
            {plan.freeAction === 'available' ? (
              <Button asChild variant="outline" className="mt-3">
                <Link href="/needs/new">Write a need</Link>
              </Button>
            ) : null}
          </Section>
        )}
        {credits.length > 0 ? (
          <Section
            id="credits"
            title="Credits"
            intro="One credit is one need or one referral without a plan. You cannot transfer credits or change them into money."
          >
            <p className="mb-3 text-lg">You have {plan.credits} credits.</p>
            <ul>
              {credits.map((entry) => (
                <li
                  key={entry.id}
                  className="flex justify-between gap-4 border-line border-b py-3 last:border-0"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {entry.reason ?? `Used for ${entry.needTitle ?? 'a need'}`}
                    <span className="block text-muted">{formatDate(entry.createdAt)}</span>
                  </span>
                  <span className="tabular-nums">
                    {entry.change > 0 ? `+${entry.change}` : entry.change}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {price?.refundRules ? (
          <Section id="refunds" title="Refunds">
            <p className="max-w-[70ch] whitespace-pre-line [overflow-wrap:anywhere]">
              {price.refundRules}
            </p>
          </Section>
        ) : null}
        <Section id="rewards" title="Rewards">
          <p className="text-lg">
            {price
              ? `We keep ${formatPercent(price.commissionBps)} of each reward that you earn. `
              : ''}
            Rewards that you earned stay yours when the plan ends.
          </p>
        </Section>
      </Panel>
    </>
  );
}
