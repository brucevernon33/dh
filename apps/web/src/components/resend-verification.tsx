'use client';

import { Button, Notice } from '@dh/ui';
import { useState } from 'react';
import { authClient, authMessage } from '@/lib/auth-client';

export function ResendVerification({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setState('sending');
    setError(null);
    const result = await authClient.sendVerificationEmail({
      email,
      callbackURL: '/verify-email?verified=1',
    });
    if (result.error) {
      setError(authMessage(result.error));
      setState('idle');
    } else {
      setState('sent');
    }
  };

  return (
    <div className="mt-5 grid gap-3">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {state === 'sent' ? (
        <Notice tone="ok">We sent the email again. Use the newest link.</Notice>
      ) : (
        <Button pending={state === 'sending'} onClick={send}>
          {state === 'sending' ? 'Sending…' : 'Send the email again'}
        </Button>
      )}
    </div>
  );
}
