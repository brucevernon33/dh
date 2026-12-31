'use client';

import type { Referral } from '@dh/api/client';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { paymentPage } from '@/lib/payment-page';

const NO_CONTACT = 'All sides of the referral can read this text. Do not write contact data.';

/** Shows only the actions that the API permits now. */
export function ReferralActions({
  id,
  actions,
  cost,
}: Pick<Referral, 'id' | 'actions'> & {
  /** The amount that the requester pays for the acceptance. */
  cost: string | null;
}) {
  const can = (action: Referral['actions'][number]) => actions.includes(action);
  if (actions.length === 0) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2">
      {can('accept') ? (
        <ConfirmDialog
          trigger="Accept"
          title="Accept this referral"
          description={`You pay ${cost ?? 'the reward'} now, and the platform holds it. A fee for success comes back to you if there is no success in 80 days. After the payment, you see the name and the contact data of the person. Use them only for this need.`}
          statement="I accept the reward terms and the protection period of this need."
          confirm="Accept and pay"
          confirmPending="Opening the payment…"
          done="The payment page opens"
          action={async () => {
            const { data } = await api.referrals.accept(id);
            window.location.assign(paymentPage(data.url));
          }}
        />
      ) : null}
      {can('succeed') ? (
        <ConfirmDialog
          trigger="Confirm success"
          title="Confirm the success"
          description="The success condition of the need is true. The reward for success becomes due. You cannot change this."
          confirm="Confirm success"
          confirmPending="Confirming…"
          done="Success confirmed"
          action={() => api.referrals.succeed(id)}
        />
      ) : null}
      {can('start') ? (
        <ConfirmDialog
          trigger="Start"
          triggerVariant="outline"
          title="Start the work"
          description="All sides see that the work with this person is in progress."
          confirm="Start work"
          confirmPending="Starting…"
          done="The referral is in progress"
          action={() => api.referrals.start(id)}
        />
      ) : null}
      {can('reject') ? (
        <ReasonDialog
          trigger="Reject"
          triggerLabel="Reject this referral"
          title="Reject this referral"
          description="The referrer sees your reason, and can open a dispute."
          hint={NO_CONTACT}
          confirm="Reject referral"
          confirmPending="Rejecting…"
          danger
          done="Referral rejected"
          action={(reason) => api.referrals.reject(id, reason)}
        />
      ) : null}
      {can('dispute') ? (
        <ReasonDialog
          trigger="Open a dispute"
          triggerLabel="Open a dispute for this referral"
          title="Open a dispute"
          description="An administrator examines the referral and decides. One dispute is possible for each referral."
          hint={NO_CONTACT}
          confirm="Open dispute"
          confirmPending="Opening…"
          done="Dispute opened"
          action={(reason) => api.referrals.dispute(id, reason)}
        />
      ) : null}
      {can('remove_consent') ? (
        <ConfirmDialog
          trigger="Remove my consent"
          triggerVariant="outline"
          title="Remove your consent"
          description="The requester cannot see your contact data on this platform after this. An open referral closes."
          confirm="Remove consent"
          confirmPending="Removing…"
          danger
          done="Consent removed"
          action={() => api.referrals.removeConsent(id)}
        />
      ) : null}
    </div>
  );
}
