'use client';

import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function RevokeRole({ id, person, role }: { id: string; person: string; role: string }) {
  return (
    <ReasonDialog
      trigger="Revoke"
      triggerLabel={`Revoke ${role} of ${person}`}
      title={`Revoke ${role}?`}
      description={`${person} loses this role immediately. The account stays active.`}
      confirm="Revoke role"
      confirmPending="Revoking…"
      danger
      done={`${person} no longer has the role ${role}`}
      action={(reason) => api.admin.roles.revoke(id, reason)}
    />
  );
}
