'use client';

import { Button, Field, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { PasswordInput } from '@/components/password-input';
import { type AuthFailure, authClient } from '@/lib/auth-client';
import { newPasswordError, useForm } from '@/lib/use-form';
import { ChangeError } from './change-error';

export function PasswordForm() {
  const router = useRouter();
  const toast = useToast();
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<AuthFailure | null>(null);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      currentPassword: data.get('currentPassword') ? undefined : 'Enter your present password.',
      newPassword: newPasswordError(String(data.get('newPassword') ?? '')),
    }),
    submit: async (data) => {
      setError(null);
      const result = await authClient.changePassword({
        currentPassword: String(data.get('currentPassword')),
        newPassword: String(data.get('newPassword')),
        revokeOtherSessions: true,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      form.current?.reset();
      toast({ title: 'Password changed', description: 'Your other sessions ended.' });
      router.refresh();
    },
  });
  return (
    <form {...formProps} ref={form} className="grid gap-4">
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Present password" error={errors.currentPassword}>
        <PasswordInput name="currentPassword" autoComplete="current-password" />
      </Field>
      <Field label="New password" hint="Use 12 characters or more." error={errors.newPassword}>
        <PasswordInput name="newPassword" autoComplete="new-password" />
      </Field>
      <Button type="submit" variant="outline" pending={pending} className="justify-self-start">
        {pending ? 'Saving…' : 'Change password'}
      </Button>
    </form>
  );
}
