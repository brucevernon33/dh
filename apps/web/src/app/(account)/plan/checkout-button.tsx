'use client';

import { Button, Notice } from '@dh/ui';
import { type ReactNode, useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

/** Opens the payment page of the provider. */
export function CheckoutButton({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pay = async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign((await api.plan.checkout()).data.url);
    } catch (problem) {
      setError(apiMessage(problem));
      setPending(false);
    }
  };
  return (
    <div className="mt-5 grid justify-items-start gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button pending={pending} onClick={pay}>
        {children}
      </Button>
    </div>
  );
}
