'use client';

import { Button, Checkbox, Field, Notice, Textarea, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

export function RespondForm({ code, hasPhone }: { code: string; hasPhone: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      consent: data.has('consent') ? undefined : 'Your consent is necessary to continue.',
    }),
    submit: async (data) => {
      try {
        const { data: referral } = await api.links.respond(code, {
          consent: true,
          sharePhone: data.has('sharePhone'),
          note: text(data, 'note') || null,
        });
        toast({ title: 'Answer sent', description: 'The requester examines it now.' });
        return () => router.push(`/referrals/${referral.id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Note (optional)"
        hint="Tell why you fit. The requester and the referrer can read it. Do not write contact data."
      >
        <Textarea name="note" maxLength={1000} />
      </Field>
      <div>
        <Checkbox
          name="consent"
          label="The requester can see my name and email address after they accept me."
          error={errors.consent}
        />
        {hasPhone ? (
          <Checkbox name="sharePhone" label="They can also see my phone number." />
        ) : null}
      </div>
      <div>
        <Button type="submit" pending={pending}>
          {pending ? 'Sending…' : 'I am interested'}
        </Button>
      </div>
    </form>
  );
}
