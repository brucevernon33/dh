import { Button } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { hasPasskey, requireMe, serverApi } from '@/lib/api';
import { HomePrism } from './home-prism';

export const metadata: Metadata = { title: 'Home' };

export default async function SignedInHome() {
  const me = await requireMe();
  const [{ data: organisations }, passkey] = await Promise.all([
    serverApi().then((api) => api.organisations.list({ limit: 1 })),
    hasPasskey(),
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
        <HomePrism />
      </div>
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
