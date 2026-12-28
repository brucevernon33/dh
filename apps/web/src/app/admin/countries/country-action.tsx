'use client';

import type { AdminCountry, CountryStatus } from '@dh/api/client';
import { Field, Select } from '@dh/ui';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { countryStatusNames } from '@/lib/text';

const results: Record<CountryStatus, string> = {
  active: 'Open: people can create accounts',
  draft: 'Draft: new accounts are not possible',
  stopped: 'Stopped: new accounts are not possible',
};

export function CountryAction({
  country,
}: {
  country: Pick<AdminCountry, 'code' | 'name' | 'status'>;
}) {
  const others = (Object.keys(results) as CountryStatus[]).filter(
    (status) => status !== country.status,
  );
  return (
    <ReasonDialog
      trigger="Change status"
      triggerLabel={`Change status of ${country.name}`}
      title={`Change the status of ${country.name}`}
      description={`The status is now ${countryStatusNames[country.status].toLowerCase()}. Existing accounts stay.`}
      confirm="Change status"
      confirmPending="Changing…"
      done={`The status of ${country.name} changed`}
      action={(reason, data) =>
        api.admin.countries.update(country.code, {
          status: data.get('status') as CountryStatus,
          reason,
        })
      }
    >
      <Field label="New status">
        <Select name="status" defaultValue={others[0]}>
          {others.map((status) => (
            <option key={status} value={status}>
              {results[status]}
            </option>
          ))}
        </Select>
      </Field>
    </ReasonDialog>
  );
}
