import type { Me, Permission } from '@dh/api/client';
import { Button, EmptyState } from '@dh/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { has, hasIn } from '@/lib/access';
import { hasPasskey, requireMe } from '@/lib/api';
import { SignInAgainButton } from './sign-in-again-button';

/**
 * Explains why an admin page does not open. The API refuses the data in each case,
 * thus this check only gives a better message.
 */
export async function adminGate(
  permission: Permission,
  /** True: a role for one country is not sufficient. */
  isGlobal = false,
): Promise<{ me: Me; refusal: null } | { me: Me; refusal: ReactNode }> {
  const me = await requireMe();
  if (!has(me, 'admin.panel.view')) {
    return {
      me,
      refusal: (
        <Refusal title="This area is for administrators">
          <p>Your account has no admin role. If you need one, ask a superadmin.</p>
        </Refusal>
      ),
    };
  }
  if (me.authStrength === 'password') {
    const ready = me.user.twoFactorEnabled || (await hasPasskey()) === true;
    return { me, refusal: <StrongFactor ready={ready} /> };
  }
  if (isGlobal ? !hasIn(me, permission, null) : !has(me, permission)) {
    return {
      me,
      refusal: (
        <Refusal title="Your role does not include this page">
          <p>The menu shows the pages that you can open.</p>
        </Refusal>
      ),
    };
  }
  return { me, refusal: null };
}

function Refusal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto mt-6 max-w-2xl rounded-card border border-line bg-surface">
      <EmptyState
        as="h1"
        title={title}
        action={
          <Button asChild>
            <Link href="/home">Go to home</Link>
          </Button>
        }
      >
        {children}
      </EmptyState>
    </div>
  );
}

function StrongFactor({ ready }: { ready: boolean }) {
  const steps = [
    {
      title: 'Add a passkey or an authenticator app',
      text: 'A passkey uses your fingerprint, face or device PIN. An app gives you a code.',
      done: ready,
    },
    {
      title: 'Sign in again with it',
      text: 'This session started with a password only. A new sign-in makes it strong.',
      done: false,
    },
  ];
  return (
    <div className="mx-auto mt-6 max-w-2xl rounded-card border border-line bg-surface p-6 sm:p-10">
      <h1 className="text-[2.125rem] leading-[1.08]">Admin pages need a stronger sign-in</h1>
      <p className="mt-3 text-muted">
        Admin pages show personal data and change accounts. A password alone is not sufficient.
      </p>
      <ol className="mt-7">
        {steps.map((step) => (
          <li key={step.title} className="flex gap-4 border-line border-t py-5">
            <span
              aria-hidden="true"
              className={`mt-0.5 size-9 shrink-0 rounded-full ${step.done ? 'sphere' : 'border-[1.5px] border-thread border-dashed'}`}
            />
            <div>
              <h2 className="font-medium text-lg tracking-normal">
                {step.title}
                {step.done ? <span className="text-ok"> (done)</span> : null}
              </h2>
              <p className="text-muted">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        {ready ? (
          <SignInAgainButton next="/admin">Sign in again</SignInAgainButton>
        ) : (
          <Button asChild>
            <Link href="/security#factors">Open security settings</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
