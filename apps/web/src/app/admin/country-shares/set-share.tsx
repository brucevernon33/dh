'use client';

import { Field, Input, Select } from '@dh/ui';
import { FormProblem, ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { parsePercent } from '@/lib/money';
import { text } from '@/lib/use-form';

export function SetShare({ countries }: { countries: { code: string; name: string }[] }) {
  const options = countries.map(({ code, name }) => (
    <option key={code} value={code}>
      {name}
    </option>
  ));
  return (
    <ReasonDialog
      trigger="Set a share"
      triggerLabel="Set a share"
      title="Set the share of two countries"
      description="Use the value of the written contract. It applies to payments after this change."
      confirm="Save share"
      confirmPending="Saving…"
      done="The share is saved"
      action={(reason, data) => {
        const shareBps = parsePercent(text(data, 'share'));
        if (shareBps === null)
          throw new FormProblem('Write the share as a percentage, for example 70.');
        return api.admin.countryShares.set({
          requesterCountry: text(data, 'requester'),
          referrerCountry: text(data, 'referrer'),
          shareBps,
          reason,
        });
      }}
    >
      <Field label="Country of the requester">
        <Select name="requester">{options}</Select>
      </Field>
      <Field label="Country of the referrer">
        <Select name="referrer" defaultValue={countries[1]?.code}>
          {options}
        </Select>
      </Field>
      <Field label="Share of the requester country (%)">
        <Input name="share" inputMode="decimal" defaultValue="100" maxLength={6} />
      </Field>
    </ReasonDialog>
  );
}
