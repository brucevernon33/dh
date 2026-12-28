'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function RemovePromotion({ id, name }: { id: string; name: string }) {
  return (
    <ReasonDialog
      trigger="Remove"
      triggerLabel={`Remove the promotion of ${name}`}
      title={`Remove the promotion of ${name}`}
      description="Users do not see it any more. The need stays public. The buyer gets no refund automatically."
      confirm="Remove promotion"
      confirmPending="Removing…"
      danger
      done="The promotion is removed"
      action={(reason) => api.admin.promotions.remove(id, reason)}
    />
  );
}

export function CityAction({
  placeId,
  city,
  isOpen,
}: {
  placeId: string;
  city: string;
  isOpen: boolean;
}) {
  return (
    <ReasonDialog
      trigger={isOpen ? 'Close' : 'Open'}
      triggerLabel={`${isOpen ? 'Close' : 'Open'} the positions of ${city}`}
      title={`${isOpen ? 'Close' : 'Open'} the positions of ${city}`}
      description={
        isOpen
          ? 'Users cannot make new bids for this city. A sold position stays.'
          : 'The city gets five sponsored positions for each hour. Users can bid for them.'
      }
      confirm={isOpen ? 'Close positions' : 'Open positions'}
      confirmPending="Saving…"
      danger={isOpen}
      done={isOpen ? 'The positions are closed' : 'The positions are open'}
      action={(reason) => api.admin.promotions.setCity(placeId, !isOpen, reason)}
    />
  );
}
