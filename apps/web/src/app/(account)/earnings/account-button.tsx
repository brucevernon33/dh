'use client';

import { Button, Notice } from '@dh/ui';
import { type ReactNode, useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

/** Opens the page of the provider where the person writes the bank data. */
export function AccountButton({ provider, children }: { provider: string; children: ReactNode }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign((await api.earnings.openPayoutAccount(provider)).data.url);
    } catch (problem) {
      setError(apiMessage(problem));
      setPending(false);
    }
  };
  return (
    <div className="grid justify-items-start gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button pending={pending} onClick={open}>
        {children}
      </Button>
    </div>
  );
}
