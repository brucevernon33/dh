'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function DismissAction({ id, name }: { id: string; name: string }) {
  return (
    <ReasonDialog
      trigger="Dismiss"
      triggerLabel={`Dismiss the report about ${name}`}
      triggerVariant="quiet"
      title="Dismiss the report"
      description="The item does not change. All open reports of this item close."
      confirm="Dismiss report"
      confirmPending="Saving…"
      done="Report dismissed"
      action={(reason) => api.admin.reports.dismiss(id, reason)}
    />
  );
}
