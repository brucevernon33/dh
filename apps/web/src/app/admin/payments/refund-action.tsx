'use client';

import type { Payment } from '@dh/api/client';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function RefundAction({
  id,
  kind,
  userName,
}: Pick<Payment, 'id' | 'kind'> & { userName: string }) {
  return (
    <ReasonDialog
      trigger="Refund"
      triggerLabel={`Refund the payment of ${userName}`}
      title={`Refund the payment of ${userName}`}
      description={
        kind === 'plan'
          ? 'The full amount goes back, and the plan stops immediately.'
          : kind === 'promotion'
            ? 'The full amount goes back, and the position ends. This is possible only before its hour starts.'
            : kind === 'agent_budget'
              ? 'The agent stops its spending. The money that it did not use goes back. A completed order stays.'
              : 'The rewards that the platform still holds go back. A reward that the referrer earned stays.'
      }
      confirm="Refund payment"
      confirmPending="Refunding…"
      danger
      done="The refund is on its way"
      action={(reason) => api.admin.payments.refund(id, reason)}
    />
  );
}
