'use client';

import { Button, ErrorState } from '@dh/ui';

/** The content of each error.tsx file. The digest connects the report to the server log. */
export function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error && typeof error === 'object' && 'digest' in error ? String(error.digest) : null;
  return (
    <div className="mx-auto mt-8 max-w-2xl rounded-card border border-line bg-surface">
      <ErrorState
        as="h1"
        title="This page did not load"
        action={<Button onClick={() => retry()}>Try again</Button>}
      >
        <p>The server did not respond as expected. Your data did not change.</p>
        {digest ? <p className="mt-1 text-[0.9375rem]">Reference: {digest}</p> : null}
      </ErrorState>
    </div>
  );
}
