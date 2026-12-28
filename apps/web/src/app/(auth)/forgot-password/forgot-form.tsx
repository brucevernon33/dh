'use client';

import { Button, Field, Input, Notice } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';
import { authClient, authMessage } from '@/lib/auth-client';
import { emailError, text, useForm } from '@/lib/use-form';

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({ email: emailError(text(data, 'email')) }),
    submit: async (data) => {
      const result = await authClient.requestPasswordReset({
        email: text(data, 'email'),
        redirectTo: '/reset-password',
      });
      if (result.error) return authMessage(result.error);
      setSent(true);
    },
  });
  return (
    <>
      {sent ? (
        <Notice tone="ok" title="Check your email">
          If this address has an account, a link to set a new password is on its way.
        </Notice>
      ) : (
        <form {...formProps} className="grid gap-5">
          {formError ? <Notice tone="danger">{formError}</Notice> : null}
          <Field label="Email" error={errors.email}>
            <Input name="email" type="email" autoComplete="username" />
          </Field>
          <Button type="submit" pending={pending}>
            {pending ? 'Sending…' : 'Send the link'}
          </Button>
        </form>
      )}
      <p className="mt-4">
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-link">
          Go back to sign-in
        </Link>
      </p>
    </>
  );
}
