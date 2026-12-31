'use client';

import { Button, Checkbox, Field, Input, Notice, Textarea, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { emailError, text, useForm } from '@/lib/use-form';

const DAY = 86_400_000;
const MAX_DAYS = 90;
/** The day ends in UTC, the same as for a need. Each person then sees the same last day. */
const endOf = (day: string) => new Date(`${day}T23:59:59.000Z`);
/** The calendar day of the person, as the date control gives it. */
const localDay = (days: number) => new Date(Date.now() + days * DAY).toLocaleDateString('sv');
/** The API has the same limit. This check gives the message at the field. */
function dayError(day: string): string | undefined {
  if (!day) return 'Select the last day.';
  return endOf(day).getTime() > Date.now() && day <= localDay(MAX_DAYS)
    ? undefined
    : `Select a day in the next ${MAX_DAYS} days.`;
}

export function NewOpportunityForm() {
  const router = useRouter();
  const toast = useToast();
  const [hasPerson, setHasPerson] = useState(true);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      title: text(data, 'title').length < 5 ? 'Use 5 to 120 characters.' : undefined,
      description: text(data, 'description').length < 10 ? 'Use 10 to 5000 characters.' : undefined,
      category: text(data, 'category').length < 2 ? 'Use 2 to 60 characters.' : undefined,
      endsOn: dayError(text(data, 'endsOn')),
      name: hasPerson && !text(data, 'name') ? 'Enter the name.' : undefined,
      email: hasPerson ? emailError(text(data, 'email')) : undefined,
      permission:
        hasPerson && !data.has('permission')
          ? 'Ask the person first, then select this statement.'
          : undefined,
    }),
    submit: async (data) => {
      try {
        const { data: saved } = await api.opportunities.create({
          title: text(data, 'title'),
          description: text(data, 'description'),
          category: text(data, 'category'),
          city: text(data, 'city') || null,
          endsAt: endOf(text(data, 'endsOn')).toISOString(),
          person: hasPerson ? { name: text(data, 'name'), email: text(data, 'email') } : null,
          permissionConfirmed: hasPerson,
        });
        toast({
          title: hasPerson ? 'We ask the person for consent' : 'Your opportunity is public',
        });
        return () => router.push(`/opportunities/${saved.id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Title" error={errors.title}>
        <Input name="title" maxLength={120} placeholder="A finance lead who looks for a new job" />
      </Field>
      <Field
        label="Description"
        hint="This text is public. Do not write names or contact data."
        error={errors.description}
      >
        <Textarea name="description" maxLength={5000} />
      </Field>
      <Field label="Category" error={errors.category}>
        <Input name="category" maxLength={60} />
      </Field>
      <Field label="City (optional)">
        <Input name="city" maxLength={100} />
      </Field>
      <Field label="Last day" hint="A maximum of 90 days from today." error={errors.endsOn}>
        <Input name="endsOn" type="date" />
      </Field>
      <Checkbox
        name="hasPerson"
        label="This opportunity is about a person."
        checked={hasPerson}
        onChange={(event) => setHasPerson(event.target.checked)}
      />
      {hasPerson ? (
        <>
          <Field label="Name of the person" hint="Requesters do not see it." error={errors.name}>
            <Input name="name" maxLength={100} autoComplete="off" />
          </Field>
          <Field
            label="Email of the person"
            hint="We ask the person for consent. The text stays hidden until then."
            error={errors.email}
          >
            <Input name="email" type="email" autoComplete="off" />
          </Field>
          <Checkbox
            name="permission"
            label="The person permits me to give this data, and is 18 years or older."
            error={errors.permission}
          />
        </>
      ) : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? 'Sending…' : 'Send opportunity'}
        </Button>
      </div>
    </form>
  );
}
