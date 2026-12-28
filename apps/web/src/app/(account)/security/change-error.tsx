'use client';

import { Notice } from '@dh/ui';
import { type AuthFailure, authMessage, needsNewSignIn, signInAgain } from '@/lib/auth-client';

/** Shows why a change failed. When a new sign-in corrects it, the user can start it here. */
export function ChangeError({ error }: { error: AuthFailure | null }) {
  if (!error) return null;
  return (
    <Notice tone="danger">
      <p>{authMessage(error)}</p>
      {needsNewSignIn(error) ? (
        <button
          type="button"
          className="min-h-11 font-medium text-link"
          onClick={() => signInAgain('/security')}
        >
          Sign in again
        </button>
      ) : null}
    </Notice>
  );
}
