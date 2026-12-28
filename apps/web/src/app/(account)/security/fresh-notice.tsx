'use client';

import { Button } from '@dh/ui';
import { useEffect, useState } from 'react';
import { signInAgain } from '@/lib/auth-client';

/** The server refuses a change of a factor when the last sign-in is too old. Tell the user early. */
export function FreshNotice({ freshUntil }: { freshUntil: string }) {
  const [old, setOld] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const remaining = new Date(freshUntil).getTime() - Date.now();
    const timer = setTimeout(() => setOld(true), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [freshUntil]);

  if (!old) return null;
  return (
    <div
      role="status"
      className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-panel bg-warn-soft px-5 py-4 text-warn"
    >
      <p className="min-w-0 flex-1 basis-64">
        Your last sign-in was some time ago. To add or change a passkey or an authenticator app,
        sign in again.
      </p>
      <Button
        variant="outline"
        pending={pending}
        className="border-current text-warn hover:bg-transparent hover:underline"
        onClick={() => {
          setPending(true);
          signInAgain('/security').catch(() => setPending(false));
        }}
      >
        Sign in again
      </Button>
    </div>
  );
}
