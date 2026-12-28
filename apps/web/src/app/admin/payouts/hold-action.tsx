'use client';

import type { Payout } from '@dh/api/client';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function HoldAction({
  id,
  onHold,
  userName,
}: Pick<Payout, 'id' | 'onHold'> & { userName: string }) {
  return onHold ? (
    <ReasonDialog
      trigger="Release"
      triggerLabel={`Release the payout of ${userName}`}
      title={`Release the payout of ${userName}`}
      description="The money goes to the payment provider. You cannot stop it after that."
      confirm="Release payout"
      confirmPending="Releasing…"
      done="The payout continues"
      action={(reason) => api.admin.payouts.release(id, reason)}
    />
  ) : (
    <ReasonDialog
      trigger="Hold"
      triggerLabel={`Hold the payout of ${userName}`}
      title={`Hold the payout of ${userName}`}
      description="The money does not go out until an administrator releases the payout."
      confirm="Hold payout"
      confirmPending="Holding…"
      done="The payout is on hold"
      action={(reason) => api.admin.payouts.hold(id, reason)}
    />
  );
}
