'use client';

import type { DraftProposal } from '@dh/api/client';
import { Button, Field, Notice, Textarea } from '@dh/ui';
import { type ComponentProps, useState } from 'react';
import { Section } from '@/components/page-head';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';
import { NeedForm } from '../need-form';

/** The form for a new need. The assistant can fill it, but only the person can save it. */
export function NewNeed({
  hasAssistant,
  ...props
}: Omit<ComponentProps<typeof NeedForm>, 'need' | 'proposal'> & { hasAssistant: boolean }) {
  const [proposals, setProposals] = useState<DraftProposal[]>([]);
  return (
    <>
      {hasAssistant ? (
        <Section
          id="assistant"
          title="Start with the assistant"
          intro="The assistant writes a proposal in the form. You change it, and only you can save it."
        >
          <AssistantForm onDraft={(draft) => setProposals((old) => [...old, draft])} />
        </Section>
      ) : null}
      <Section
        id="need"
        title="What you look for"
        intro="This makes a draft. You can read it again before you publish it."
      >
        {proposals.length > 0 ? (
          <Notice tone="ok" className="mb-5">
            The proposal is in the form. Examine each field before you save it.
          </Notice>
        ) : null}
        {/* A new key puts the values of a new proposal in the form. */}
        <NeedForm key={proposals.length} {...props} proposal={proposals.at(-1)} />
      </Section>
    </>
  );
}

function AssistantForm({ onDraft }: { onDraft: (draft: DraftProposal) => void }) {
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      idea: text(data, 'idea').length < 5 ? 'Write 5 characters or more.' : undefined,
    }),
    submit: async (data) => {
      try {
        onDraft((await api.assistant.draft(text(data, 'idea'))).data);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Tell us in your own words"
        hint="An AI service reads this text. We remove email addresses and phone numbers first."
        error={errors.idea}
      >
        <Textarea name="idea" rows={4} maxLength={4000} />
      </Field>
      <div>
        <Button type="submit" variant="outline" pending={pending}>
          {pending ? 'Writing…' : 'Write a proposal'}
        </Button>
      </div>
    </form>
  );
}
