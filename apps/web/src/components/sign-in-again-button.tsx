'use client';

import { Button } from '@dh/ui';
import { type ReactNode, useState } from 'react';
import { signInAgain } from '@/lib/auth-client';

export function SignInAgainButton({ next, children }: { next: string; children: ReactNode }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      pending={pending}
      onClick={() => {
        setPending(true);
        signInAgain(next).catch(() => setPending(false));
      }}
    >
      {children}
    </Button>
  );
}
