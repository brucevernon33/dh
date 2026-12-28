'use client';

import { Button, Notice } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

export function PayForm({ id, hasFailed }: { id: string; hasFailed: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<'paid' | 'failed' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const complete = async (outcome: 'paid' | 'failed') => {
    setPending(outcome);
    setError(null);
    try {
      await api.testCheckout.complete(id, outcome);
      router.refresh();
    } catch (problem) {
      setError(apiMessage(problem));
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="grid gap-4">
      {error || hasFailed ? (
        <Notice tone="danger">{error ?? 'The payment failed. You can try again.'}</Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          pending={pending === 'paid'}
          disabled={pending !== null}
          onClick={() => complete('paid')}
        >
          Pay
        </Button>
        {hasFailed ? null : (
          <Button
            variant="outline"
            pending={pending === 'failed'}
            disabled={pending !== null}
            onClick={() => complete('failed')}
          >
            Make the payment fail
          </Button>
        )}
      </div>
    </div>
  );
}
