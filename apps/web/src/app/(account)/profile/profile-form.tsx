'use client';

import { Button, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { authClient, authMessage } from '@/lib/auth-client';
import { text, useForm } from '@/lib/use-form';

export function ProfileForm({ name }: { name: string }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({ name: text(data, 'name') ? undefined : 'Enter your name.' }),
    submit: async (data) => {
      const result = await authClient.updateUser({ name: text(data, 'name') });
      if (result.error) return authMessage(result.error);
      toast({ title: 'Name saved' });
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Name" hint="Members of your organisations see this name." error={errors.name}>
        <Input name="name" defaultValue={name} autoComplete="name" maxLength={100} />
      </Field>
      <Button type="submit" pending={pending} className="justify-self-start">
        {pending ? 'Saving…' : 'Save name'}
      </Button>
    </form>
  );
}
