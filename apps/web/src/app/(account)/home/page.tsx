import type { Need, Referral } from '@dh/api/client';
import { Button } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { candidateName } from '@/components/referral-list';
import { SponsoredNeeds } from '@/components/sponsored-needs';
import { hasPasskey, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { needTypeNames, placeText } from '@/lib/text';
import { HomePrism } from './home-prism';

export const metadata: Metadata = { title: 'Home' };

const OPEN: Referral['status'][] = ['sent', 'consented', 'accepted', 'in_progress'];

/** The needs of the open referrals, each with its person. Without referrals: the newest needs. */
async function prismData() {
  const api = await serverApi();
  const { data, nextCursor } = await api.referrals.list({ limit: 100 });
  const open = data.filter(({ role, status }) => role === 'referrer' && OPEN.includes(status));
  const byNeed = [...new Map(open.map((item) => [item.need.id, item])).values()].slice(0, 3);
  const found = await Promise.all(
    // The requester can close a need. Then the referrer possibly cannot read it.
    byNeed.map(async (referral) => ({
      referral,
      need: await api.needs.get(referral.need.id).then(
        (result) => result.data,
        () => null,
      ),
    })),
  );
  const pairs = found.filter((pair): pair is { referral: Referral; need: Need } =>
    Boolean(pair.need),
  );
  const needs =
    pairs.length > 0 ? pairs.map(({ need }) => need) : (await api.needs.list({ limit: 3 })).data;
  return {
    contacts: pairs.map(({ referral }) => ({ id: referral.id, name: candidateName(referral) })),
    needs: needs.map((need, index) => {
      const contactId = pairs[index]?.referral.id;
      return {
        id: need.id,
        reward: formatMoney(need.successFee ?? need.acceptedFee ?? 0, need.currency),
        title: need.title,
        detail: `${needTypeNames[need.type]}, ${placeText(need)}, ${need.successFee === null ? 'each accepted referral' : 'after success'}`,
        ...(contactId ? { contactId } : {}),
      };
    }),
    openReferrals: `${open.length}${nextCursor ? '+' : ''}`,
  };
}

export default async function SignedInHome() {
  const me = await requireMe();
  const [{ data: organisations }, { data: plan }, { data: sponsored }, passkey, prism] =
    await Promise.all([
      serverApi().then((api) => api.organisations.list({ limit: 1 })),
      serverApi().then((api) => api.plan.get()),
      serverApi().then((api) => api.promotions.current()),
      hasPasskey(),
      prismData(),
    ]);
  const strong = me.user.twoFactorEnabled || passkey === true;

  const steps = [
    {
      done: me.user.phoneNumberVerified,
      title: 'Confirm your phone number',
      text: 'We send a code to your phone.',
      href: '/security#phone',
      action: 'Confirm phone',
    },
    {
      done: strong,
      title: 'Secure your sign-in',
      text: 'Add a passkey or an authenticator app.',
      href: '/security#factors',
      action: 'Secure sign-in',
    },
    {
      done: plan.status !== 'none',
      title: 'Get a yearly plan',
      text: 'You need it to send referrals and to share links.',
      href: '/plan',
      action: 'See the plan',
    },
    {
      done: organisations.length > 0,
      title: 'Add your organisation',
      text: 'You need one only if you act for a company.',
      href: '/organisations/new',
      action: 'Add organisation',
    },
  ];
  const open = steps.filter((step) => !step.done);
  const firstName = me.user.name.trim().split(/\s+/)[0];

  return (
    <>
      <h1 className="mt-6 text-[clamp(2.125rem,4.4vw,3.5rem)] leading-[1.04] [overflow-wrap:anywhere] sm:mt-10">
        Hello, {firstName}
      </h1>
      <div className="mt-8">
        <HomePrism {...prism} />
      </div>
      <SponsoredNeeds items={sponsored} />
      <section aria-labelledby="prepare" className="mt-20">
        <h2 id="prepare" className="text-[clamp(1.75rem,3.2vw,2.5rem)] leading-tight">
          {open.length > 0 ? 'Prepare your account' : 'Your account is ready'}
        </h2>
        <ul className="mt-6 rounded-card border border-edge bg-surface px-5 shadow-lift sm:px-8">
          {steps.map((step) => (
            <li
              key={step.title}
              className="flex flex-wrap items-center gap-x-5 gap-y-3 border-line border-t py-5 first:border-0"
            >
              <span
                aria-hidden="true"
                className={`size-9 shrink-0 rounded-full ${step.done ? 'sphere' : 'border-[1.5px] border-thread border-dashed'}`}
              />
              <div className="min-w-0 flex-1 basis-52">
                <h3 className="font-medium text-lg tracking-normal">{step.title}</h3>
                <p className="text-muted">{step.done ? 'Done' : step.text}</p>
              </div>
              {step.done ? null : (
                <Button asChild variant="outline">
                  <Link href={step.href}>{step.action}</Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
