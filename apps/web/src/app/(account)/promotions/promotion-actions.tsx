'use client';

import type { NewPurchase } from '@dh/api/client';
import { Button, Dialog, DialogContent, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { feeInput, formatMoney, parseMoney } from '@/lib/money';
import { paymentPage } from '@/lib/payment-page';
import { text, useForm } from '@/lib/use-form';

export function CancelBid({ id, time }: { id: string; time: string }) {
  return (
    <ConfirmDialog
      trigger="Cancel bid"
      triggerLabel={`Cancel bid for ${time}`}
      triggerVariant="quiet"
      title={`Cancel the bid for ${time}`}
      description="You can make a new bid until the bids close."
      confirm="Cancel this bid"
      confirmPending="Cancelling…"
      danger
      done="The bid is cancelled"
      action={() => api.promotions.cancelBid(id)}
    />
  );
}

/** Opens the payment page of the provider for a position. */
function useCheckout() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async (checkout: () => ReturnType<typeof api.promotions.checkout>) => {
    setPending(true);
    setError(null);
    try {
      window.location.assign(paymentPage((await checkout()).data.url));
    } catch (problem) {
      setError(apiMessage(problem));
      setPending(false);
    }
  };
  return { pending, error, open };
}

export function PayPosition({ id }: { id: string }) {
  const { pending, error, open } = useCheckout();
  return (
    <div className="grid justify-items-start gap-2">
      <Button size="sm" pending={pending} onClick={() => open(() => api.promotions.checkout(id))}>
        Pay
      </Button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

export function BuyPosition({
  purchase,
  time,
  total,
}: {
  purchase: NewPurchase;
  time: string;
  total: string;
}) {
  const { pending, error, open } = useCheckout();
  return (
    <div className="grid justify-items-start gap-2 sm:justify-items-end">
      <Button
        size="sm"
        aria-label={`Buy for ${total}, ${time}`}
        pending={pending}
        onClick={() => open(() => api.promotions.buy(purchase))}
      >
        Buy for {total}
      </Button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

type BidProps = {
  purchase: NewPurchase;
  time: string;
  minimum: number;
  current: number | null;
  currency: string;
  tax: string;
};

export function BidAction(props: BidProps) {
  const [open, setOpen] = useState(false);
  const { time, minimum, current, currency, tax } = props;
  const action = current === null ? 'Bid' : 'Change bid';
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        size="sm"
        variant="outline"
        aria-label={`${action} for ${time}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {action}
      </Button>
      <DialogContent
        title={`Bid for ${time}`}
        description={`The minimum is ${formatMoney(minimum, currency)}. You pay the next lower bid plus one step, and never more than your bid. The tax of ${tax} comes on top.`}
      >
        <BidForm {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function BidForm({ purchase, minimum, current, currency, onDone }: BidProps & { onDone(): void }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => {
      const amount = parseMoney(text(data, 'amount'), currency);
      if (amount === null) return { amount: 'Write the bid as a number.' };
      return {
        amount: amount < minimum ? `Bid ${formatMoney(minimum, currency)} or more.` : undefined,
      };
    },
    submit: async (data) => {
      try {
        await api.promotions.bid({
          ...purchase,
          amount: parseMoney(text(data, 'amount'), currency) ?? 0,
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'Your bid is saved' });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label={`Highest price in ${currency}, without tax`}
        hint="Other users do not see your bid. If you win, you have one hour to pay."
        error={errors.amount}
      >
        <Input
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={feeInput(current ?? minimum, currency)}
        />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Saving…' : 'Save bid'}
      </Button>
    </form>
  );
}
