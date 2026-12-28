'use client';

import type { Country } from '@dh/api/client';
import { Button, Field, Input, Select, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/reason-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { text } from '@/lib/use-form';

export function AddException({ countries }: { countries: Pick<Country, 'code' | 'name'>[] }) {
  return (
    <ReasonDialog
      trigger="Add exception"
      triggerLabel="Add exception for a network"
      title="Add a network exception"
      description="The platform keeps a code of the address, not the address. Write a name in the reason."
      confirm="Add exception"
      confirmPending="Saving…"
      done="Exception added"
      action={(reason, data) =>
        api.admin.networkExceptions.add({
          ip: text(data, 'ip'),
          countryCode: text(data, 'countryCode'),
          maxAccounts: Number(text(data, 'maxAccounts')),
          reason,
        })
      }
    >
      <Field label="IP address">
        <Input name="ip" autoComplete="off" spellCheck={false} />
      </Field>
      <Field label="Country">
        <Select name="countryCode" defaultValue={countries[0]?.code}>
          {countries.map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Maximum number of accounts" hint="From 6 to 10000.">
        <Input name="maxAccounts" type="number" min={6} max={10000} defaultValue={50} />
      </Field>
    </ReasonDialog>
  );
}

export function RemoveException({ id, reason }: { id: string; reason: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const remove = async () => {
    setPending(true);
    try {
      await api.admin.networkExceptions.remove(id);
      toast({ title: 'Exception removed' });
      router.refresh();
    } catch (error) {
      toast({ title: 'Nothing changed', description: apiMessage(error), tone: 'danger' });
    } finally {
      setPending(false);
    }
  };
  return (
    <Button
      variant="quiet"
      size="sm"
      disabled={pending}
      aria-label={`Remove the exception: ${reason}`}
      onClick={remove}
    >
      Remove
    </Button>
  );
}
