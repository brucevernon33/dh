'use client';

import { Button, Field, Input, Notice, Select, useToast } from '@dh/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

export function NewPartnerForm() {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      name: text(data, 'name').length < 2 ? 'Enter the name of your product.' : undefined,
      website: text(data, 'website').startsWith('https://')
        ? undefined
        : 'Enter an address that starts with https://.',
    }),
    submit: async (data) => {
      try {
        const { id } = (
          await api.partners.request({
            name: text(data, 'name'),
            website: text(data, 'website'),
            mode: data.get('mode') === 'live' ? 'live' : 'test',
          })
        ).data;
        toast({ title: 'Your request waits for approval' });
        return () => router.push(`/partner/${id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Name of the product"
        hint="People see this name before they connect."
        error={errors.name}
      >
        <Input name="name" maxLength={100} autoComplete="off" />
      </Field>
      <Field label="Website" error={errors.website}>
        <Input name="website" type="url" inputMode="url" placeholder="https://" maxLength={500} />
      </Field>
      <Field label="Access" hint="Test access has its own people, needs and referrals.">
        <Select name="mode" defaultValue="test">
          <option value="test">Test: no true people and no money</option>
          <option value="live">Live: true people and true rewards</option>
        </Select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={pending}>
          {pending ? 'Sending…' : 'Send request'}
        </Button>
        <Button asChild variant="quiet">
          <Link href="/partner">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
