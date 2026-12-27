'use client';

import { PARTNER_SCOPES } from '@dh/api/client';
import { Checkbox, Field, Input, Select, Textarea } from '@dh/ui';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormProblem } from '@/components/reason-dialog';
import { SecretDialog } from '@/components/secret-dialog';
import { api } from '@/lib/browser-api';
import { scopeNames } from '@/lib/text';
import { text } from '@/lib/use-form';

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
