'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function ReleaseReward({ id, userName }: { id: string; userName: string }) {
  return (
    <ReasonDialog
      trigger="Release"
      triggerLabel={`Release the reward of ${userName}`}
      title={`Release the reward of ${userName}`}
      description="The referrer can ask for a payout of this money. Examine the payment first."
      confirm="Release reward"
      confirmPending="Releasing…"
      done="The reward continues"
      action={(reason) => api.admin.rewards.release(id, reason)}
    />
  );
}
