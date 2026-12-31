'use client';

import { PARTNER_SCOPES } from '@dh/api/client';
import { Button, Checkbox, Field, Input, Notice, Select, Textarea, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormProblem } from '@/components/reason-dialog';
import { SecretDialog } from '@/components/secret-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { parseMoney } from '@/lib/money';
import { scopeNames } from '@/lib/text';
import { text, useForm } from '@/lib/use-form';

export function AddApplication({ partnerId }: { partnerId: string }) {
  return (
    <SecretDialog
      trigger="Add application"
      title="Add an application"
      description="An administrator examines the name, the addresses and the rights."
      confirm="Add application"
      confirmPending="Adding…"
      done="The application waits for approval"
      action={async (data) => {
        const scopes = PARTNER_SCOPES.filter((scope) => data.has(scope));
        if (scopes.length === 0) throw new FormProblem('Select one right or more.');
        const added = (
          await api.partners.addClient(partnerId, {
            name: text(data, 'name'),
            redirectUris: text(data, 'redirectUris').split(/\s+/).filter(Boolean),
            scopes,
            hasSecret: data.get('kind') === 'server',
          })
        ).data;
        return [
          { label: 'Client id', value: added.clientId },
          ...(added.clientSecret ? [{ label: 'Client secret', value: added.clientSecret }] : []),
        ];
      }}
    >
      <Field label="Name" hint="People see it before they connect.">
        <Input name="name" maxLength={100} autoComplete="off" />
      </Field>
      <Field label="Type">
        <Select name="kind" defaultValue="server">
          <option value="server">On a server, which can keep a secret</option>
          <option value="device">On a computer or a phone, without a secret</option>
        </Select>
      </Field>
      <Field label="Return addresses" hint="One https address on each line.">
        <Textarea name="redirectUris" rows={2} />
      </Field>
      <fieldset>
        <legend className="mb-1 font-medium">Rights</legend>
        {PARTNER_SCOPES.map((scope) => (
          <Checkbox key={scope} name={scope} label={scopeNames[scope]} />
        ))}
      </fieldset>
    </SecretDialog>
  );
}

export function AddWebhook({ partnerId }: { partnerId: string }) {
  return (
    <SecretDialog
      trigger="Add webhook"
      title="Add a webhook"
      description="We try each message eight times in 24 hours."
      confirm="Add webhook"
      confirmPending="Adding…"
      done="The webhook is active"
      action={async (data) => {
        const added = (await api.partners.addWebhook(partnerId, text(data, 'url'))).data;
        return [{ label: 'Signing secret', value: added.secret }];
      }}
    >
      <Field label="Address" hint="A public https address on the standard port.">
        <Input name="url" type="url" inputMode="url" placeholder="https://" maxLength={500} />
      </Field>
    </SecretDialog>
  );
}

export function AddTestUser({ partnerId }: { partnerId: string }) {
  return (
    <SecretDialog
      trigger="Add test person"
      title="Add a test person"
      description="This person can use only your test applications. You can add a maximum of 20."
      confirm="Add test person"
      confirmPending="Adding…"
      done="The test person is ready"
      action={async () => {
        const { email, password } = (await api.partners.addTestUser(partnerId)).data;
        return [
          { label: 'Email', value: email },
          { label: 'Password', value: password },
        ];
      }}
    />
  );
}

export function StopItem({
  kind,
  partnerId,
  id,
  name,
}: {
  kind: 'client' | 'webhook';
  partnerId: string;
  id: string;
  name: string;
}) {
  const isClient = kind === 'client';
  return (
    <ConfirmDialog
      trigger="Stop"
      triggerLabel={`Stop ${name}`}
      triggerVariant="outline"
      title={`Stop ${name}`}
      description={
        isClient
          ? 'The application loses access for all people immediately. You cannot start it again.'
          : 'We send no more messages to this address. You cannot start it again.'
      }
      confirm={isClient ? 'Stop application' : 'Stop webhook'}
      confirmPending="Stopping…"
      danger
      done={isClient ? 'The application is stopped' : 'The webhook is stopped'}
      action={() =>
        isClient ? api.partners.stopClient(partnerId, id) : api.partners.stopWebhook(partnerId, id)
      }
    />
  );
}

/** One payment in each line, for example "INV-104: 5.90". */
export function SendReport({ partnerId, currency }: { partnerId: string; currency: string }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, formError, pending } = useForm({
    validate: () => ({}),
    submit: async (data) => {
      const lines = [];
      for (const line of text(data, 'lines').split('\n')) {
        if (!line.trim()) continue;
        const [reference = '', value = ''] = line.split(':');
        const amount = parseMoney(value.trim(), currency);
        if (amount === null) return `Write "${line.trim()}" as the reference and the amount.`;
        lines.push({ reference: reference.trim(), amount });
      }
      try {
        await api.partners.sendReport(partnerId, { month: text(data, 'month'), lines });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Report sent' });
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Month" hint="For example 2027-01. A new report replaces the old one.">
        <Input name="month" inputMode="numeric" maxLength={7} placeholder="2027-01" />
      </Field>
      <Field
        label="Payments"
        hint={`One line for each payment: your reference, a colon, and the amount in ${currency}.`}
      >
        <Textarea name="lines" rows={5} placeholder="INV-104: 5.90" />
      </Field>
      <Button type="submit" pending={pending} className="justify-self-start">
        {pending ? 'Sending…' : 'Send report'}
      </Button>
    </form>
  );
}
