'use client';

import type { Need } from '@dh/api/client';
import { Button } from '@dh/ui';
import Link from 'next/link';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

/** Shows only the actions that the API permits now. */
export function NeedActions({
  need,
}: {
  need: Pick<Need, 'id' | 'organisationId' | 'permissions'>;
}) {
  const { edit, submit, approve, close, refer, promote } = need.permissions;
  if (!(edit || submit || approve || close || refer || promote)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {refer ? (
        <Button asChild>
          <Link href={`/needs/${need.id}/refer`}>Refer a person</Link>
        </Button>
      ) : null}
      {promote ? (
        <Button asChild variant="outline">
          <Link href={`/promotions/new?need=${need.id}`}>Promote this need</Link>
        </Button>
      ) : null}
      {submit ? (
        <ConfirmDialog
          trigger={need.organisationId ? 'Send for approval' : 'Publish'}
          title={need.organisationId ? 'Send this need for approval' : 'Publish this need'}
          description={
            need.organisationId
              ? 'An approver of your organisation examines the need, then it goes to all members.'
              : 'All members can see the need. You cannot edit it after this.'
          }
          statement="I will pay the reward when the condition is true."
          confirm={need.organisationId ? 'Send' : 'Publish need'}
          confirmPending="Sending…"
          done={need.organisationId ? 'The need waits for approval' : 'The need is published'}
          action={() => api.needs.submit(need.id)}
        />
      ) : null}
      {approve ? (
        <>
          <ConfirmDialog
            trigger="Approve"
            title="Approve this need"
            description="All members can see the need. Your organisation must pay the reward."
            confirm="Approve need"
            confirmPending="Approving…"
            done="The need is published"
            action={() => api.needs.approve(need.id)}
          />
          <ReasonDialog
            trigger="Return"
            triggerLabel="Return to the author"
            title="Return this need"
            description="The need becomes a draft again. The author sees your reason."
            hint="Do not write an email address or a phone number."
            confirm="Return need"
            confirmPending="Returning…"
            done="The need is a draft again"
            action={(reason) => api.needs.returnToDraft(need.id, reason)}
          />
        </>
      ) : null}
      {edit ? (
        <Button asChild variant="outline">
          <Link href={`/needs/${need.id}/edit`}>Edit</Link>
        </Button>
      ) : null}
      {close ? (
        <ConfirmDialog
          trigger="Close"
          triggerVariant="quiet"
          title="Close this need"
          description="The need does not accept new referrals. The referrals that you have stay open. You cannot open it again."
          confirm="Close need"
          confirmPending="Closing…"
          danger
          done="The need is closed"
          action={() => api.needs.close(need.id)}
        />
      ) : null}
    </div>
  );
}
