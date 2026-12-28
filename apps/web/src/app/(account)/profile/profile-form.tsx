'use client';

import { Button, Field, Input, Notice, Select, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { authClient, authMessage } from '@/lib/auth-client';
import { api, apiMessage } from '@/lib/browser-api';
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

/** `zones` comes from the server, because the list of a browser can be different. */
export function TimeZoneForm({ value, zones }: { value: string; zones: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, formError, pending } = useForm({
    validate: () => ({}),
    submit: async (data) => {
      try {
        await api.setTimeZone(text(data, 'timeZone'));
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Time zone saved' });
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Time zone" hint="All dates and times use it.">
        <Select name="timeZone" defaultValue={value}>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll('_', ' ')}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" pending={pending} className="justify-self-start">
        {pending ? 'Saving…' : 'Save time zone'}
      </Button>
    </form>
  );
}
