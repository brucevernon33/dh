'use client';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { api } from '@/lib/browser-api';

export function DecideOrder({ id, title, price }: { id: string; title: string; price: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmDialog
        trigger="Approve order"
        triggerLabel={`Approve order ${title}`}
        title={`Approve ${title}`}
        description={`The seller starts now. We pay ${price} from your total only if the result passes.`}
        confirm="Approve"
        confirmPending="Approving…"
        done="The seller got the order"
        action={() => api.agents.decideOrder(id, 'approve')}
      />
      <ConfirmDialog
        trigger="Refuse order"
        triggerLabel={`Refuse order ${title}`}
        triggerVariant="outline"
        title={`Refuse ${title}`}
        description="The order ends. The agent can use the money for a different order."
        confirm="Refuse"
        confirmPending="Refusing…"
        danger
        done="The order is refused"
        action={() => api.agents.decideOrder(id, 'refuse')}
      />
    </div>
  );
}
