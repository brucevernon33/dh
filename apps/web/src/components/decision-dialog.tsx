'use client';

import type { DecisionInput } from '@dh/api/client';
import { Field, Select } from '@dh/ui';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

/** A page on the server cannot send a function, thus it sends the name of the list. */
const actions = {
  appeal: (id: string, body: DecisionInput) => api.admin.appeals.resolve(id, body),
  reviewAppeal: (id: string, body: DecisionInput) => api.admin.reviewAppeals.resolve(id, body),
  privacy: (id: string, body: DecisionInput) => api.admin.privacyRequests.resolve(id, body),
  organisation: (id: string, body: DecisionInput) => api.admin.organisations.resolve(id, body),
  countryCheck: (id: string, body: DecisionInput) => api.admin.countryChecks.resolve(id, body),
  signUp: (id: string, body: DecisionInput) => api.admin.signUps.resolve(id, body),
};

export function DecisionDialog({
  subject,
  id,
  title,
  label,
  description,
  accept,
  refuse,
}: {
  subject: keyof typeof actions;
  id: string;
  title: string;
  /** Names the item for a screen reader. */
  label: string;
  description: string;
  /** Without it, the person can only refuse. */
  accept: string | null;
  refuse: string;
}) {
  return (
    <ReasonDialog
      trigger="Decide"
      triggerLabel={label}
      title={title}
      description={description}
      hint="The person can read this text. Do not write contact data."
      confirm="Save decision"
      confirmPending="Saving…"
      done="Decision saved"
      action={(reason, data) =>
        actions[subject](id, { isAccepted: data.get('decision') === 'accept', reason })
      }
    >
      <Field label="Decision">
        <Select name="decision" defaultValue="refuse">
          <option value="refuse">{refuse}</option>
          {accept ? <option value="accept">{accept}</option> : null}
        </Select>
      </Field>
    </ReasonDialog>
  );
}
