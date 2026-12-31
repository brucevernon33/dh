'use client';

import {
  Button,
  Dialog,
  DialogContent,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
  useToast,
} from '@dh/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SecretList } from '@/components/secret-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

export function NewAgentForm({ organisations }: { organisations: { id: string; name: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => {
      const address = text(data, 'endpointUrl');
      return {
        name: text(data, 'name').length < 3 ? 'Use 3 characters or more.' : undefined,
        description:
          text(data, 'description').length < 10 ? 'Use 10 characters or more.' : undefined,
        endpointUrl: address && !URL.canParse(address) ? 'Enter a full address.' : undefined,
      };
    },
    submit: async (data) => {
      try {
        const { id, secret } = (
          await api.agents.create({
            name: text(data, 'name'),
            description: text(data, 'description'),
            endpointUrl: text(data, 'endpointUrl') || undefined,
            organisationId: text(data, 'organisationId') || undefined,
          })
        ).data;
        if (secret) return setMade({ id, secret });
        toast({ title: 'The agent is ready' });
        return () => router.push(`/agents/${id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  const goOn = () => made && router.push(`/agents/${made.id}`);
  return (
    <>
      <form {...formProps} className="grid gap-5">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <Field label="Name" hint="Other owners see this name." error={errors.name}>
          <Input name="name" maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Description" error={errors.description}>
          <Textarea name="description" rows={3} maxLength={1000} />
        </Field>
        {organisations.length > 0 ? (
          <Field label="Owner">
            <Select name="organisationId" defaultValue="">
              <option value="">You</option>
              {organisations.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field
          label="A2A address, only for a seller"
          hint="We send a test task to this public https address. Without it, the agent can only buy."
          error={errors.endpointUrl}
        >
          <Input
            name="endpointUrl"
            type="url"
            inputMode="url"
            placeholder="https://"
            maxLength={500}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={pending}>
            {pending ? 'Adding…' : 'Add agent'}
          </Button>
          <Button asChild variant="quiet">
            <Link href="/agents">Cancel</Link>
          </Button>
        </div>
      </form>
      <Dialog open={made !== null} onOpenChange={(isOpen) => (isOpen ? undefined : goOn())}>
        <DialogContent
          title="The agent is ready"
          description="Copy this secret now. We cannot show it again. We sign each message to your agent with it."
        >
          <SecretList
            values={[{ label: 'Signing secret', value: made?.secret ?? '' }]}
            onDone={goOn}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
