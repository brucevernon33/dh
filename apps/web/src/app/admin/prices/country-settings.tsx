'use client';

import type { CountryPriceOverview } from '@dh/api/client';
import { Checkbox, Field, Input, Textarea } from '@dh/ui';
import { FormProblem, ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { feeInput, parseMoney } from '@/lib/money';
import { text } from '@/lib/use-form';

type Props = { country: CountryPriceOverview };

/** One level in each line, for example "1000: 12.50". */
export function PriceLevels({ country }: Props) {
  const { countryCode, countryName, currency, levels } = country;
  const save = (reason: string, data: FormData) => {
    const lines = text(data, 'levels')
      .split('\n')
      .filter((line) => line.trim());
    const values = lines.map((line) => {
      const [users = '', price = ''] = line.split(':');
      const planPrice = parseMoney(price.trim(), currency);
      if (!/^\d{1,9}$/.test(users.trim()) || planPrice === null) {
        throw new FormProblem(`Write "${line.trim()}" as the users and the price: 1000: 12.50`);
      }
      return { minPaidUsers: Number(users), planPrice };
    });
    return api.admin.prices.setLevels(countryCode, values, reason);
  };
  return (
    <ReasonDialog
      trigger="Price levels"
      triggerLabel={`Price levels of ${countryName}`}
      title={`Price levels of ${countryName}`}
      description="When a country reaches a level, the platform proposes its price. A superadmin must approve it."
      confirm="Save levels"
      confirmPending="Saving…"
      done="The levels are saved"
      action={save}
    >
      <Field
        label="Levels"
        hint={`One line for each level: paid users, a colon, and the price in ${currency} without tax.`}
      >
        <Textarea
          name="levels"
          rows={4}
          defaultValue={levels
            .map(
              ({ minPaidUsers, planPrice }) => `${minPaidUsers}: ${feeInput(planPrice, currency)}`,
            )
            .join('\n')}
        />
      </Field>
    </ReasonDialog>
  );
}

export function CountrySettings({ country, canLimit }: Props & { canLimit: boolean }) {
  const { countryCode, countryName, currency } = country;
  const save = (reason: string, data: FormData) => {
    const amount = (name: string) => {
      const value = parseMoney(text(data, name), currency);
      if (value === null) throw new FormProblem('Write each limit as a number.');
      return value;
    };
    const rules = text(data, 'rules').trim();
    const seller = text(data, 'seller').trim();
    return api.admin.prices.setCountry(countryCode, {
      ...(canLimit && {
        minPlanPrice: amount('lowest'),
        maxPlanPrice: amount('highest'),
        providerMinimum: amount('provider'),
      }),
      freeAction: data.has('free'),
      ...(rules && { refundRules: rules }),
      ...(seller && { invoiceSeller: seller }),
      reason,
    });
  };
  return (
    <ReasonDialog
      trigger="Settings"
      triggerLabel={`Settings of ${countryName}`}
      title={`Settings of ${countryName}`}
      description="The refund rules are public. Users who already have the free need keep it."
      confirm="Save settings"
      confirmPending="Saving…"
      done="The settings are saved"
      action={save}
    >
      {canLimit ? (
        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="Lowest price">
            <Input
              name="lowest"
              inputMode="decimal"
              defaultValue={feeInput(country.minPlanPrice, currency)}
            />
          </Field>
          <Field label="Highest price">
            <Input
              name="highest"
              inputMode="decimal"
              defaultValue={feeInput(country.maxPlanPrice, currency)}
            />
          </Field>
          <Field label="Provider minimum">
            <Input
              name="provider"
              inputMode="decimal"
              defaultValue={feeInput(country.providerMinimum, currency)}
            />
          </Field>
        </div>
      ) : null}
      <Checkbox
        name="free"
        label="A new user can publish one need without a plan"
        defaultChecked={country.freeAction}
      />
      <Field label="Refund rules" hint="Use 20 to 4,000 characters.">
        <Textarea name="rules" rows={5} maxLength={4000} defaultValue={country.refundRules ?? ''} />
      </Field>
      <Field
        label="Seller on the invoices"
        hint="The legal name, the address and the tax number of the company in this country."
      >
        <Textarea
          name="seller"
          rows={3}
          maxLength={1000}
          defaultValue={country.invoiceSeller ?? ''}
        />
      </Field>
    </ReasonDialog>
  );
}
