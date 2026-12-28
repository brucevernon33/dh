'use client';

import { Button, Dialog, DialogContent, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { parseMoney } from '@/lib/money';
import { text, useForm } from '@/lib/use-form';

type Props = { partnerId: string; currency: string };

export function RecordPayment(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Record a payment
      </Button>
      <DialogContent
        title="Record a payment"
        description="The user paid a yearly plan to this partner. The plan starts immediately."
      >
        <PaymentForm {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({ partnerId, currency, onDone }: Props & { onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      amount:
        parseMoney(text(data, 'amount'), currency) === null
          ? `Write an amount in ${currency}.`
          : undefined,
      paidOn: text(data, 'paidOn') ? undefined : 'Select the date.',
    }),
    submit: async (data) => {
      try {
        await api.admin.partners.recordPayment(partnerId, {
          email: text(data, 'email'),
          reference: text(data, 'reference'),
          amount: parseMoney(text(data, 'amount'), currency) ?? 0,
          paidOn: text(data, 'paidOn'),
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Payment recorded' });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Email of the user">
        <Input name="email" type="email" autoComplete="off" maxLength={254} />
      </Field>
      <Field label="Reference of the partner" hint="The number of the payment at the partner.">
        <Input name="reference" autoComplete="off" maxLength={60} />
      </Field>
      <Field label={`Amount with tax (${currency})`} error={errors.amount}>
        <Input name="amount" inputMode="decimal" />
      </Field>
      <Field label="Payment date" error={errors.paidOn}>
        <Input name="paidOn" type="date" />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Saving…' : 'Record payment'}
      </Button>
    </form>
  );
}
