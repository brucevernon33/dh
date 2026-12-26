'use client';

import type { UserStatus } from '@dh/api/client';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function UserAction({
  user,
}: {
  user: { id: string; name: string; email: string; status: UserStatus };
}) {
  if (user.status === 'active') {
    return (
      <ReasonDialog
        trigger="Suspend"
        triggerLabel={`Suspend ${user.name}`}
        title={`Suspend ${user.name}?`}
        description={`${user.email} is signed out on all devices and cannot sign in.`}
        confirm="Suspend user"
        confirmPending="Suspending…"
        danger
        done={`${user.name} is suspended`}
        action={(reason) => api.admin.users.suspend(user.id, reason)}
      />
    );
  }
  if (user.status === 'suspended') {
    return (
      <ReasonDialog
        trigger="Restore"
        triggerLabel={`Restore ${user.name}`}
        title={`Restore ${user.name}?`}
        description={`${user.email} can sign in again.`}
        confirm="Restore user"
        confirmPending="Restoring…"
        done={`${user.name} is active again`}
        action={(reason) => api.admin.users.restore(user.id, reason)}
      />
    );
  }
  return null;
}
