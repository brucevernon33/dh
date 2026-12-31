'use client';

import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
  useToast,
} from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { emailError, text, useForm } from '@/lib/use-form';

export function StopOpportunity({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger="Stop"
      triggerVariant="outline"
      title="Stop this opportunity"
      description="Requesters cannot see it after this. We delete the data of the person. You cannot start it again."
      confirm="Stop opportunity"
      confirmPending="Stopping…"
      danger
      done="The opportunity is stopped"
      action={() => api.opportunities.stop(id)}
    />
  );
}

export function AskForOpportunity({
  id,
  needs,
}: {
  id: string;
  needs: { id: string; title: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, formError, pending } = useForm({
    validate: () => ({}),
    submit: async (data) => {
      try {
        await api.opportunities.request(id, text(data, 'needId'));
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Request sent' });
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Your need"
        hint="The referrer gets the reward of this need if the referral is successful."
      >
        <Select name="needId">
          {needs.map((need) => (
            <option key={need.id} value={need.id}>
              {need.title}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" pending={pending} className="justify-self-start">
        {pending ? 'Sending…' : 'Send request'}
      </Button>
    </form>
  );
}

type AnswerProps = { id: string; requestId: string; need: string; namesPerson: boolean };

export function AnswerRequest(props: AnswerProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <Button
          size="sm"
          aria-haspopup="dialog"
          aria-label={`Accept the request for ${props.need}`}
          onClick={() => setOpen(true)}
        >
          Accept
        </Button>
        <DialogContent
          title="Accept this request"
          description="We send a referral for this need, and ask the person for consent to it."
        >
          <AcceptForm {...props} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        trigger="Refuse"
        triggerLabel={`Refuse the request for ${props.need}`}
        triggerVariant="outline"
        title="Refuse this request"
        description="The requester gets a message. You cannot change this decision."
        confirm="Refuse request"
        confirmPending="Sending…"
        done="The request is refused"
        action={() => api.opportunities.answer(props.id, props.requestId, { accept: false })}
      />
    </div>
  );
}

function AcceptForm({ id, requestId, namesPerson, onDone }: AnswerProps & { onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      name: namesPerson || text(data, 'name') ? undefined : 'Enter the name.',
      email: namesPerson ? undefined : emailError(text(data, 'email')),
      permission: data.has('permission')
        ? undefined
        : 'Ask the person first, then select this statement.',
    }),
    submit: async (data) => {
      try {
        await api.opportunities.answer(id, requestId, {
          accept: true,
          person: namesPerson ? null : { name: text(data, 'name'), email: text(data, 'email') },
          note: text(data, 'note') || null,
          permissionConfirmed: true,
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Referral sent', description: 'The person gets an email from us.' });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      {namesPerson ? null : (
        <>
          <Field label="Name of the person" error={errors.name}>
            <Input name="name" maxLength={100} autoComplete="off" />
          </Field>
          <Field label="Email of the person" error={errors.email}>
            <Input name="email" type="email" autoComplete="off" />
          </Field>
        </>
      )}
      <Field label="Note (optional)" hint="Tell why this person fits. Do not write contact data.">
        <Textarea name="note" maxLength={1000} />
      </Field>
      <Checkbox
        name="permission"
        label="The person permits me to give this data for this need."
        error={errors.permission}
      />
      <Button type="submit" pending={pending}>
        {pending ? 'Sending…' : 'Send referral'}
      </Button>
    </form>
  );
}
