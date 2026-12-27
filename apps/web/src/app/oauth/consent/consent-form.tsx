'use client';

import { Button, Notice } from '@dh/ui';
import { useState } from 'react';
import { type AuthFailure, authClient, authMessage } from '@/lib/auth-client';

type Answer = 'accept' | 'refuse';

export function ConsentForm() {
  const [pending, setPending] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (choice: Answer) => {
    setPending(choice);
    setError(null);
    const result = await authClient.$fetch<{ url: string }>('/oauth2/consent', {
      method: 'POST',
      // The server signed this query. It must stay the same.
      body: { accept: choice === 'accept', oauth_query: window.location.search.slice(1) },
    });
    if (result.data) {
      window.location.assign(result.data.url);
      return;
    }
    const failure = result.error as AuthFailure;
    setError(
      failure.status === 400
        ? 'This request is too old. Go back to the application and start again.'
        : authMessage(failure),
    );
    setPending(null);
  };

  return (
    <div className="mt-6 grid gap-3">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        pending={pending === 'accept'}
        disabled={pending !== null}
        onClick={() => answer('accept')}
      >
        {pending === 'accept' ? 'Connecting…' : 'Connect'}
      </Button>
      <Button
        variant="outline"
        pending={pending === 'refuse'}
        disabled={pending !== null}
        onClick={() => answer('refuse')}
      >
        Do not connect
      </Button>
    </div>
  );
}
