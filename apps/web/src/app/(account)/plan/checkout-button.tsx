'use client';

import { Button, Checkbox, Notice } from '@dh/ui';
import { type ReactNode, useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { paymentPage } from '@/lib/payment-page';

type CheckoutButtonProps = {
  children: ReactNode;
  /** The statement of the consent to automatic renewal. Without it, there is no such choice. */
  renewal?: string | undefined;
};

/** Opens the payment page of the provider. */
export function CheckoutButton({ children, renewal }: CheckoutButtonProps) {
  const [renews, setRenews] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pay = async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign(paymentPage((await api.plan.checkout({ renews })).data.url));
    } catch (problem) {
      setError(apiMessage(problem));
      setPending(false);
    }
  };
  return (
    <div className="mt-5 grid justify-items-start gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {renewal ? (
        <Checkbox
          label={renewal}
          checked={renews}
          onChange={(event) => setRenews(event.target.checked)}
        />
      ) : null}
      <Button pending={pending} onClick={pay}>
        {children}
      </Button>
    </div>
  );
}
