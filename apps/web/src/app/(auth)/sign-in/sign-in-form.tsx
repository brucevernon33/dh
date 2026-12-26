'use client';

import { Button, Field, Input, Notice } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PasswordInput } from '@/components/password-input';
import { type AuthFailure, authClient, authMessage } from '@/lib/auth-client';
import { withNext } from '@/lib/next-path';
import { emailError, text, useForm } from '@/lib/use-form';

export function SignInForm({ next }: { next: string }) {
  const [unverified, setUnverified] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [passkeyPending, setPasskeyPending] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  // A full page load makes the server read the new session.
  const enter = () => window.location.assign(next);

  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      email: emailError(text(data, 'email')),
      password: data.get('password') ? undefined : 'Enter your password.',
    }),
    submit: async (data) => {
      setUnverified(null);
      setResent(false);
      setPasskeyError(null);
      const email = text(data, 'email');
      const result = await authClient.signIn.email({
        email,
        password: String(data.get('password')),
      });
      if (result.error) {
        if (result.error.code === 'EMAIL_NOT_VERIFIED') {
          setUnverified(email);
          return;
        }
        return authMessage(result.error);
      }
      if ('twoFactorRedirect' in result.data && result.data.twoFactorRedirect) {
        window.location.assign(withNext('/two-factor', next));
        return;
      }
      enter();
    },
  });

  const signInWithPasskey = async () => {
    setPasskeyPending(true);
    setPasskeyError(null);
    const result = await authClient.signIn.passkey();
    if (result?.error) {
      setPasskeyError(authMessage(result.error as AuthFailure));
      setPasskeyPending(false);
    } else {
      enter();
    }
  };

  const resend = async () => {
    if (!unverified) return;
    const result = await authClient.sendVerificationEmail({
      email: unverified,
      callbackURL: '/verify-email?verified=1',
    });
    if (result.error) setPasskeyError(authMessage(result.error));
    else setResent(true);
  };

  const problem = formError ?? passkeyError;
  return (
    <>
      {unverified ? (
        <Notice tone="warn" title="Confirm your email address first" className="mb-5">
          {resent ? (
            <p>We sent a new link. Open it to confirm your address.</p>
          ) : (
            <>
              <p>Open the link in the email that we sent you.</p>
              <button
                type="button"
                onClick={resend}
                className="mt-1 min-h-11 font-medium text-link"
              >
                Send the email again
              </button>
            </>
          )}
        </Notice>
      ) : null}
      {problem ? (
        <Notice tone="danger" className="mb-5">
          {problem}
        </Notice>
      ) : null}

      <form {...formProps} className="grid gap-5">
        <Field label="Email" error={errors.email}>
          <Input name="email" type="email" autoComplete="username" />
        </Field>
        <Field label="Password" error={errors.password}>
          <PasswordInput name="password" autoComplete="current-password" />
        </Field>
        <Button type="submit" pending={pending} className="mt-1">
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <div className="my-4 flex items-center gap-4 text-[0.9375rem] text-muted">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <Button
        variant="outline"
        className="w-full"
        pending={passkeyPending}
        onClick={signInWithPasskey}
      >
        {passkeyPending ? 'Waiting for your passkey…' : 'Use a passkey'}
      </Button>

      <div className="mt-5 flex flex-wrap justify-between gap-x-6">
        <Link href="/sign-up" className="inline-flex min-h-11 items-center text-link">
          Create an account
        </Link>
        <Link href="/forgot-password" className="inline-flex min-h-11 items-center text-link">
          I forgot my password
        </Link>
      </div>
    </>
  );
}
