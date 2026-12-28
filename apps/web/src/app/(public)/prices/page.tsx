import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicPage } from '@/components/public-chrome';
import { getMe, serverApi } from '@/lib/api';
import { formatMoney, formatPercent } from '@/lib/money';

export const metadata: Metadata = { title: 'Prices' };

const free = [
  'Read the needs of all requesters',
  'Give or refuse consent for a referral about you',
  'Answer a need as a candidate',
  'Publish one need, if your country offers it',
];
const paid = ['Publish needs', 'Send referrals', 'Share your referral link'];

export default async function PricesPage() {
  const [prices, signedIn] = await Promise.all([
    serverApi()
      .then((api) => api.prices())
      .then((result) => result.data),
    getMe().then(Boolean, () => false),
  ]);
  return (
    <PublicPage calm>
      <article className="shell pt-10 sm:pt-16">
        <h1 className="text-[clamp(2.25rem,5vw,4rem)] leading-[1.02] tracking-display">
          One plan, one price each year
        </h1>
        <p className="mt-5 max-w-[60ch] text-lg">
          The plan renews automatically only if you permit it. We take a commission only from a
          reward that a referrer earns.
        </p>
        {prices.length === 0 ? (
          <EmptyState title="There are no prices now">
            <p>Come back later.</p>
          </EmptyState>
        ) : (
          <ul className="mt-10 grid gap-5 sm:grid-cols-2">
            {prices.map((price) => (
              <li
                key={price.countryCode}
                className="rounded-card border border-edge bg-surface p-6 shadow-lift sm:p-8"
              >
                <h2 className="text-2xl leading-tight">{price.countryName}</h2>
                <p className="mt-3 text-[2.125rem] leading-tight tracking-display">
                  {formatMoney(price.total, price.currency)}{' '}
                  <span className="text-lg text-muted tracking-normal">for one year</span>
                </p>
                <p className="mt-2 text-muted">
                  {formatMoney(price.planPrice, price.currency)} and{' '}
                  {formatMoney(price.tax, price.currency)} tax. The commission on a reward is{' '}
                  {formatPercent(price.commissionBps)}.
                </p>
                {price.refundRules ? (
                  <details className="mt-4">
                    <summary className="cursor-pointer py-2 font-medium">Refund rules</summary>
                    <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">
                      {price.refundRules}
                    </p>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-14 grid gap-x-16 gap-y-10 sm:grid-cols-2">
          {[
            { title: 'Without a plan', items: free },
            { title: 'With a plan', items: paid },
          ].map(({ title, items }) => (
            <section key={title}>
              <h2 className="text-2xl leading-tight">{title}</h2>
              <ul className="mt-3">
                {items.map((item) => (
                  <li key={item} className="border-line border-t py-3 text-lg first:border-0">
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <Button asChild size="lg" className="mt-10">
          <Link href={signedIn ? '/plan' : '/sign-up'}>
            {signedIn ? 'See my plan' : 'Create account'}
          </Link>
        </Button>
      </article>
    </PublicPage>
  );
}
