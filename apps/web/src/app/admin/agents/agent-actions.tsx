'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function StopAgent({ id, name }: { id: string; name: string }) {
  return (
    <ReasonDialog
      trigger="Stop"
      triggerLabel={`Stop the agent ${name}`}
      title={`Stop the agent ${name}`}
      description="Its keys, offers and open sales end now. The money that it did not use goes back. The owner sees the reason."
      confirm="Stop agent"
      confirmPending="Stopping…"
      danger
      done="The agent is stopped"
      action={(reason) => api.admin.agents.stop(id, reason)}
    />
  );
}

export function HoldSale({ id, title, onHold }: { id: string; title: string; onHold: boolean }) {
  return (
    <ReasonDialog
      trigger={onHold ? 'Release' : 'Hold'}
      triggerLabel={`${onHold ? 'Release' : 'Hold'} the sale ${title}`}
      title={`${onHold ? 'Release' : 'Hold'} the sale ${title}`}
      description={
        onHold
          ? 'The seller can ask for a payout of this money. Examine the payment first.'
          : 'The seller cannot get this money until an administrator releases it.'
      }
      confirm={onHold ? 'Release sale' : 'Hold sale'}
      confirmPending="Saving…"
      danger={!onHold}
      done={onHold ? 'The sale is released' : 'The sale is on hold'}
      action={(reason) => api.admin.agents.hold(id, !onHold, reason)}
    />
  );
}
