'use client';

import type { Country } from '@dh/api/client';
import { Field, Input, Select } from '@dh/ui';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormProblem, ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { parseMoney, parsePercent } from '@/lib/money';
import { text } from '@/lib/use-form';

export function ProposePrice({
  countries,
}: {
  countries: Pick<Country, 'code' | 'name' | 'currency'>[];
}) {
  const propose = (reason: string, data: FormData) => {
    const country = countries.find(({ code }) => code === data.get('country'));
    const planPrice = parseMoney(text(data, 'price'), country?.currency ?? 'USD');
    const taxBps = parsePercent(text(data, 'tax'));
    const commissionBps = parsePercent(text(data, 'commission'));
    if (!country || planPrice === null) throw new FormProblem('Write the price as a number.');
    if (taxBps === null || commissionBps === null) {
      throw new FormProblem('Write the tax and the commission as numbers, for example 18 or 7.5.');
    }
    const promotion = text(data, 'promotion');
    const promotionPrice = promotion ? parseMoney(promotion, country.currency) : undefined;
    if (promotionPrice === null) throw new FormProblem('Write the promotion price as a number.');
    const start = text(data, 'start');
    return api.admin.prices.propose({
      countryCode: country.code,
      planPrice,
      taxBps,
      commissionBps,
      promotionPrice,
      startsAt: start ? new Date(`${start}T00:00:00Z`).toISOString() : undefined,
      reason,
    });
  };
  return (
    <ReasonDialog
      trigger="Propose a price"
      triggerLabel="Propose a price"
      triggerVariant="primary"
      title="Propose a price"
      description="The price starts only after a second superadmin approves it."
      confirm="Save proposal"
      confirmPending="Saving…"
      done="The proposal waits for a second person"
      action={propose}
    >
      <Field label="Country">
        <Select name="country" defaultValue={countries[0]?.code}>
          {countries.map(({ code, name, currency }) => (
            <option key={code} value={code}>
              {name} ({currency})
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Price for one year, without tax">
        <Input name="price" inputMode="decimal" />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Tax in %">
          <Input name="tax" inputMode="decimal" />
        </Field>
        <Field label="Commission in %">
          <Input name="commission" inputMode="decimal" />
        </Field>
      </div>
      <Field
        label="Promotion base price for one hour, without tax"
        hint="Without a value, it stays the same. The demand changes the real price."
      >
        <Input name="promotion" inputMode="decimal" />
      </Field>
      <Field label="Start date" hint="In UTC. Without a date, it starts after the approval.">
        <Input name="start" type="date" />
      </Field>
    </ReasonDialog>
  );
}

export function PriceActions({
  id,
  name,
  canApprove,
  canCancel,
}: {
  id: string;
  name: string;
  canApprove: boolean;
  canCancel: boolean;
}) {
  return (
    <>
      {canApprove ? (
        <ConfirmDialog
          trigger="Approve"
          triggerLabel={`Approve ${name}`}
          title={`Approve ${name}`}
          description="New plans and renewals use this price from its start. A paid year keeps its price."
          confirm="Approve price"
          confirmPending="Approving…"
          done="The price is approved"
          action={() => api.admin.prices.approve(id)}
        />
      ) : null}
      {canCancel ? (
        <ReasonDialog
          trigger="Cancel"
          triggerLabel={`Cancel ${name}`}
          triggerVariant="quiet"
          title={`Cancel ${name}`}
          description="The price does not start. The current price stays."
          confirm="Cancel this price"
          confirmPending="Cancelling…"
          danger
          done="The price is cancelled"
          action={(reason) => api.admin.prices.cancel(id, reason)}
        />
      ) : null}
    </>
  );
}
