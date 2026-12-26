'use client';

import { Field, Select } from '@dh/ui';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

export function DisputeAction({
  id,
  needTitle,
  requesterName,
  referrerName,
}: {
  id: string;
  needTitle: string;
  requesterName: string;
  referrerName: string;
}) {
  return (
    <ReasonDialog
      trigger="Decide"
      triggerLabel={`Decide the dispute about ${needTitle}`}
      title="Decide the dispute"
      description="The decision is final. All sides see it and its reason."
      hint="All sides of the referral can read this text. Do not write contact data."
      confirm="Save decision"
      confirmPending="Saving…"
      done="Dispute decided"
      action={(reason, data) =>
        api.admin.disputes.resolve(id, {
          decidedFor: data.get('decidedFor') === 'referrer' ? 'referrer' : 'requester',
          reason,
        })
      }
    >
      <Field label="Decision">
        <Select name="decidedFor" defaultValue="requester">
          <option value="requester">For {requesterName}: the referral is not successful</option>
          <option value="referrer">For {referrerName}: the referral is successful</option>
        </Select>
      </Field>
    </ReasonDialog>
  );
}
