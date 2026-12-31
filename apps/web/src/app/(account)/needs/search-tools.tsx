'use client';

import type { SearchFilters } from '@dh/api/client';
import { Button, Checkbox, Dialog, DialogContent, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { hrefWith } from '@/components/pager';
import { api, apiMessage } from '@/lib/browser-api';
import { type SearchData, toQuery } from '@/lib/search';
import { text, useForm } from '@/lib/use-form';

/** Changes a normal question into filters. The person sees the filters and can change them. */
export function AskForm({ data }: { data: SearchData }) {
  const router = useRouter();
  const { formProps, errors, formError, pending } = useForm({
    validate: (form) => ({ question: text(form, 'question') ? undefined : 'Write a question.' }),
    submit: async (form) => {
      try {
        const { data: filters } = await api.assistant.question(text(form, 'question'));
        return () => router.push(hrefWith('/needs', toQuery(filters, data)));
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="mb-4 grid gap-3" aria-label="Ask the assistant">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <div className="flex flex-wrap items-start gap-3">
        <Field
          label="Ask a question"
          hint="An AI service changes your question into filters."
          error={errors.question}
          className="min-w-60 flex-1"
        >
          <Input name="question" maxLength={300} placeholder="Who needs an accountant near Pune?" />
        </Field>
        <Button type="submit" variant="outline" pending={pending} className="min-h-12 sm:mt-8">
          {pending ? 'Asking…' : 'Ask'}
        </Button>
      </div>
    </form>
  );
}

export function SaveSearch({ filters, summary }: { filters: SearchFilters; summary: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Save this search
      </Button>
      <DialogContent title="Save this search" description={summary}>
        <SaveForm filters={filters} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SaveForm({ filters, onDone }: { filters: SearchFilters; onDone: () => void }) {
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({ name: text(data, 'name') ? undefined : 'Write a name.' }),
    submit: async (data) => {
      try {
        const body = { name: text(data, 'name'), filters, alerts: data.has('alerts') };
        await api.searches.create(body);
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Search saved', description: 'See it below "Saved searches".' });
      onDone();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Name of the search" error={errors.name}>
        <Input name="name" maxLength={80} />
      </Field>
      <Checkbox name="alerts" label="Send me an email for each new need" defaultChecked />
      <Button type="submit" pending={pending}>
        {pending ? 'Saving…' : 'Save search'}
      </Button>
    </form>
  );
}
