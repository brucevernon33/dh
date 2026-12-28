'use client';

import type { UserStatus } from '@dh/api/client';
import { Checkbox, Field, Input } from '@dh/ui';
import { FormProblem, ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { text } from '@/lib/use-form';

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

type Target = { id: string; name: string };

export function WarnUser({ id, name }: Target) {
  return (
    <ReasonDialog
      trigger="Warn"
      triggerLabel={`Warn ${name}`}
      title={`Warn ${name}?`}
      description="The user gets an email and sees the reason."
      hint="The user can read this text. Do not write an email address or a phone number."
      confirm="Send warning"
      confirmPending="Sending…"
      done={`${name} has a warning`}
      action={(reason, data) => api.admin.users.warn(id, reason, data.has('serious'))}
    >
      <Checkbox name="serious" label="The violation is serious: remove the free action" />
    </ReasonDialog>
  );
}

export function ChangeCredits({ id, name }: Target) {
  return (
    <ReasonDialog
      trigger="Credits"
      triggerLabel={`Credits of ${name}`}
      title={`Change the credits of ${name}`}
      description="One credit is one need or one referral without a plan."
      hint="The user can read this text. Do not write an email address or a phone number."
      confirm="Change credits"
      confirmPending="Saving…"
      done={`The credits of ${name} are changed`}
      action={(reason, data) => {
        const change = Number(text(data, 'change'));
        if (!Number.isInteger(change) || change === 0) {
          throw new FormProblem('Write a full number, but not 0.');
        }
        return api.admin.users.changeCredits(id, change, reason);
      }}
    >
      <Field label="Number of credits" hint="A negative number removes credits.">
        <Input name="change" inputMode="text" maxLength={5} defaultValue="1" />
      </Field>
    </ReasonDialog>
  );
}
