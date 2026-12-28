'use client';

import { Button, Field, Notice } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PasswordInput } from '@/components/password-input';
import { authClient, authMessage } from '@/lib/auth-client';
import { newPasswordError, useForm } from '@/lib/use-form';

export function ResetForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      password: newPasswordError(String(data.get('password') ?? '')),
      repeat:
        data.get('password') === data.get('repeat') ? undefined : 'The passwords are not the same.',
    }),
    submit: async (data) => {
      const result = await authClient.resetPassword({
        token,
        newPassword: String(data.get('password')),
      });
      if (result.error) return authMessage(result.error);
      setDone(true);
    },
  });

  if (done) {
    return (
      <>
        <Notice tone="ok" title="Your new password is set">
          We ended all your sessions. Sign in with the new password.
        </Notice>
        <Button asChild className="mt-5 w-full">
          <Link href="/sign-in">Sign in</Link>
        </Button>
      </>
    );
  }
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? (
        <Notice tone="danger">
          {formError}{' '}
          <Link href="/forgot-password" className="text-link">
            Ask for a new link
          </Link>
        </Notice>
      ) : null}
      <Field label="New password" hint="Use 12 characters or more." error={errors.password}>
        <PasswordInput name="password" autoComplete="new-password" />
      </Field>
      <Field label="New password again" error={errors.repeat}>
        <PasswordInput name="repeat" autoComplete="new-password" />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Saving…' : 'Set the new password'}
      </Button>
    </form>
  );
}
