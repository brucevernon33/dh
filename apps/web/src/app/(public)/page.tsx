import { Badge, Button } from '@dh/ui';
import Link from 'next/link';
import { PublicPage } from '@/components/public-chrome';
import { getMe, serverApi } from '@/lib/api';
import { ConsentDemo } from './consent-demo';
import { HeroPrism } from './hero-prism';

const path = [
  { title: 'Need', text: 'A company posts what it needs, the reward and the success condition.' },
  { title: 'Referral', text: 'You send a person, a company or an AI agent that fits.' },
  { title: 'Consent', text: 'The person you refer agrees before the company sees their data.' },
  { title: 'Result', text: 'The company accepts the referral and confirms the result.' },
  { title: 'Reward', text: 'The held reward goes to you, less a small commission.' },
];

const promises = [
  {
    title: 'The company that gets the value pays.',
    text: 'A job candidate never pays. The company pays the reward at the start, and the platform holds it until the success condition is true.',
  },
  {
    title: 'The first valid referral counts.',
    text: 'The platform records who sent it and when. It blocks duplicates and referrals of yourself, and the referral stays linked to you for a protection period.',
  },
  {
    title: 'Everyone sees the same status.',
    text: 'Sent, consented, accepted, in progress, successful. A company that rejects a referral must give a reason, and each side can open a dispute.',
  },
];

async function countryNames(): Promise<string | null> {
  try {
    const names = (await (await serverApi()).countries()).data.map((country) => country.name);
    if (names.length === 0) return null;
    return names.join(', ');
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const [signedIn, countries] = await Promise.all([
    getMe().then(Boolean, () => false),
    countryNames(),
  ]);

  return (
    <PublicPage>
      <section className="shell pt-3" aria-labelledby="hero">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <h1
            id="hero"
            className="max-w-[17ch] text-[clamp(2.25rem,5vw,4rem)] leading-[1.02] tracking-display"
          >
            Your network, turned into rewards.
          </h1>
          <p className="max-w-[36ch] text-lg lg:w-[300px] lg:max-w-none">
            Companies post what they need. You refer the person, supplier or AI agent that fits, and
            earn the reward.
          </p>
        </div>
        <div className="mt-8 lg:mt-7">
          <HeroPrism signedIn={signedIn} />
        </div>
        <p className="mt-9 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.9375rem]">
          <Badge>Example</Badge>
          These names and amounts are not real. Select a need to light its path.
        </p>
      </section>

      <section id="path" className="shell mt-24 sm:mt-32" aria-labelledby="path-title">
        <h2 id="path-title" className="max-w-[20ch] text-[clamp(1.875rem,4vw,3rem)] leading-[1.08]">
          One thread from need to reward
        </h2>
        <ol className="path mt-10 grid gap-x-8 lg:grid-cols-5">
          {path.map((step) => (
            <li key={step.title}>
              <span aria-hidden="true" className="sphere path-bead" />
              <h3 className="font-normal text-xl tracking-tight">{step.title}</h3>
              <p className="mt-1">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="consent"
        className="shell mt-24 grid items-center gap-x-16 gap-y-9 sm:mt-32 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
        aria-labelledby="consent-title"
      >
        <div>
          <h2
            id="consent-title"
            className="text-[clamp(1.875rem,4vw,3rem)] leading-[1.08] tracking-display"
          >
            No name leaves without a yes
          </h2>
          <p className="mt-5 max-w-[48ch] text-lg">
            The person you refer gets a private link. They can agree or refuse, without an account
            and without a payment. Until they agree, the company sees only the skill and the city.
          </p>
          <p className="mt-4 max-w-[48ch] text-lg">
            They can also remove their consent later. Then the platform stops new use of their data.
          </p>
        </div>
        <ConsentDemo />
      </section>

      <section className="shell mt-24 sm:mt-32" aria-labelledby="fair-title">
        <h2 id="fair-title" className="sr-only">
          Fair rules
        </h2>
        <dl>
          {promises.map((promise) => (
            <div
              key={promise.title}
              className="grid gap-x-16 gap-y-2 border-line border-t py-8 lg:grid-cols-2"
            >
              <dt className="max-w-[22ch] text-balance text-[clamp(1.5rem,2.6vw,2.125rem)] leading-[1.15] tracking-display [font-weight:300]">
                {promise.title}
              </dt>
              <dd className="max-w-[56ch] text-lg">{promise.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="shell mt-16" aria-labelledby="start-title">
        <div className="glass relative overflow-clip rounded-[40px] px-6 py-14 sm:px-14 sm:py-20">
          <div aria-hidden="true" className="start-orb prism-orb" />
          <div className="relative max-w-xl">
            <h2
              id="start-title"
              className="text-[clamp(1.875rem,4vw,3rem)] leading-[1.08] tracking-display"
            >
              Who do you know?
            </h2>
            <p className="mt-4 text-lg">
              Create your account, confirm your email address and add a passkey.
              {countries ? ` Open countries: ${countries}.` : ''}
            </p>
            <Button asChild size="lg" className="mt-7">
              <Link href={signedIn ? '/home' : '/sign-up'}>
                {signedIn ? 'Open my home' : 'Create account'}
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </PublicPage>
  );
}
