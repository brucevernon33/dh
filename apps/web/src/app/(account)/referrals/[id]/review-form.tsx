'use client';

import { Button, Field, Notice, Select, Textarea, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { Panel, Section } from '@/components/page-head';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

const STARS = ['5: very good', '4: good', '3: usual', '2: bad', '1: very bad'];

export function ReviewForm({ referralId }: { referralId: string }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      stars: text(data, 'stars') ? undefined : 'Select the stars.',
      body: text(data, 'body').length < 5 ? 'Write 5 characters or more.' : undefined,
    }),
    submit: async (data) => {
      try {
        const body = { stars: Number(text(data, 'stars')), body: text(data, 'body') };
        await api.reviews.create(referralId, body);
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Your review is public' });
      router.refresh();
    },
  });
  return (
    <div className="mb-5">
      <Panel>
        <Section
          id="write-review"
          title="Write a review"
          intro="Tell other members about the other party. You cannot change the review later."
        >
          <form {...formProps} className="grid gap-5">
            {formError ? <Notice tone="danger">{formError}</Notice> : null}
            <Field label="Stars" error={errors.stars}>
              <Select name="stars" defaultValue="">
                <option value="" disabled>
                  Select the stars
                </option>
                {STARS.map((label) => (
                  <option key={label} value={label[0]}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Your review"
              hint="All members can read this text. Do not write names or contact data."
              error={errors.body}
            >
              <Textarea name="body" maxLength={2000} rows={4} />
            </Field>
            <div>
              <Button type="submit" pending={pending}>
                {pending ? 'Sending…' : 'Send review'}
              </Button>
            </div>
          </form>
        </Section>
      </Panel>
    </div>
  );
}
