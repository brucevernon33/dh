'use client';

import { Button, Checkbox, Field, Input, Notice, Textarea, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { api, apiMessage } from '@/lib/browser-api';
import { emailError, text, useForm } from '@/lib/use-form';

export function ReferForm({ needId }: { needId: string }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => {
      const phone = text(data, 'phoneNumber').replace(/[\s()-]/g, '');
      return {
        name: text(data, 'name') ? undefined : 'Enter the name.',
        email: emailError(text(data, 'email')),
        phoneNumber:
          phone && !/^\+[1-9]\d{7,14}$/.test(phone)
            ? 'Start with + and the country code, for example +91.'
            : undefined,
        permissionConfirmed: data.has('permissionConfirmed')
          ? undefined
          : 'Ask the person first, then select this statement.',
      };
    },
    submit: async (data) => {
      try {
        const sent = await api.needs.refer(needId, {
          name: text(data, 'name'),
          email: text(data, 'email'),
          phoneNumber: text(data, 'phoneNumber').replace(/[\s()-]/g, '') || null,
          note: text(data, 'note') || null,
          permissionConfirmed: true,
        });
        toast({ title: 'Referral sent', description: 'The person gets an email from us.' });
        return () => router.push(`/referrals/${sent.data.id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Name of the person" error={errors.name}>
        <Input name="name" maxLength={100} autoComplete="off" />
      </Field>
      <Field label="Email of the person" error={errors.email}>
        <Input name="email" type="email" autoComplete="off" />
      </Field>
      <Field label="Phone number of the person (optional)" error={errors.phoneNumber}>
        <Input name="phoneNumber" type="tel" autoComplete="off" />
      </Field>
      <Field
        label="Note (optional)"
        hint="Tell why this person fits. The requester and the person can read it. Do not write contact data."
      >
        <Textarea name="note" maxLength={1000} />
      </Field>
      <Checkbox
        name="permissionConfirmed"
        label="The person permits me to give this data for this need."
        error={errors.permissionConfirmed}
      />
      <div>
        <Button type="submit" pending={pending}>
          {pending ? 'Sending…' : 'Send referral'}
        </Button>
      </div>
    </form>
  );
}
