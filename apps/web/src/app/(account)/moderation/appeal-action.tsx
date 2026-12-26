'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function AppealAction({ id, name }: { id: string; name: string }) {
  return (
    <ReasonDialog
      trigger="Appeal"
      triggerLabel={`Appeal against the removal of ${name}`}
      title="Appeal against the removal"
      description="A different administrator examines the item. Their decision is final."
      hint="Do not write an email address or a phone number."
      confirm="Send appeal"
      confirmPending="Sending…"
      done="An administrator will examine your appeal"
      action={(reason) => api.removals.appeal(id, reason)}
    />
  );
}
