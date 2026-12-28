'use client';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { api } from '@/lib/browser-api';

export function StopRenewal({ endsAt }: { endsAt: string }) {
  return (
    <ConfirmDialog
      trigger="Stop automatic renewal"
      triggerVariant="outline"
      title="Stop automatic renewal"
      description={`You can use your plan until ${endsAt}. Then it ends, and we charge nothing.`}
      confirm="Stop the renewal"
      confirmPending="Stopping…"
      done="Automatic renewal is off"
      action={() => api.plan.stopRenewal()}
    />
  );
}
