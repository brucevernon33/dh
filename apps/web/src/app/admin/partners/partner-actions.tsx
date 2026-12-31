'use client';

import type { PartnerStatus } from '@dh/api/client';
import { Field, Input } from '@dh/ui';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormProblem, ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { parsePercent } from '@/lib/money';
import { text } from '@/lib/use-form';

const HINT = 'The partner can read this text. Do not write contact data.';

export function PartnerActions({
  id,
  name,
  status,
}: {
  id: string;
  name: string;
  status: PartnerStatus;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === 'active' ? (
        <ReasonDialog
          trigger="Propose a share"
          triggerLabel={`Propose a share for ${name}`}
          triggerVariant="quiet"
          title={`Propose a share for ${name}`}
          description="The share is a part of our commission. A second administrator must approve it."
          confirm="Save proposal"
          confirmPending="Saving…"
          done="The proposal waits for a second person"
          action={(reason, data) => {
            const shareBps = parsePercent(text(data, 'share'));
            if (shareBps === null) throw new FormProblem('Write the share as a number.');
            return api.admin.partners.proposeShare(id, { shareBps, reason });
          }}
        >
          <Field label="Share of the commission in %">
            <Input name="share" inputMode="decimal" />
          </Field>
        </ReasonDialog>
      ) : (
        <ReasonDialog
          trigger="Approve"
          triggerLabel={`Approve ${name}`}
          triggerVariant="primary"
          title={`Approve ${name}`}
          description="The partner can then add applications. You approve each application separately."
          hint={HINT}
          confirm="Approve partner"
          confirmPending="Approving…"
          done="The partner is active"
          action={(reason) => api.admin.partners.decide(id, { decision: 'approve', reason })}
        />
      )}
      {status === 'stopped' ? null : (
        <ReasonDialog
          trigger={status === 'waiting' ? 'Refuse' : 'Stop'}
          triggerLabel={`${status === 'waiting' ? 'Refuse' : 'Stop'} ${name}`}
          title={`${status === 'waiting' ? 'Refuse' : 'Stop'} ${name}`}
          description="All applications of this partner lose access immediately."
          hint={HINT}
          confirm={status === 'waiting' ? 'Refuse partner' : 'Stop partner'}
          confirmPending="Saving…"
          danger
          done="The partner has no access"
          action={(reason) => api.admin.partners.decide(id, { decision: 'stop', reason })}
        />
      )}
    </div>
  );
}

export function ApplicationActions({
  id,
  name,
  canApprove,
}: {
  id: string;
  name: string;
  canApprove: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {canApprove ? (
        <ConfirmDialog
          trigger="Approve application"
          triggerLabel={`Approve application ${name}`}
          title={`Approve ${name}`}
          description="People can then connect this application. Examine each return address first."
          confirm="Approve"
          confirmPending="Approving…"
          done="The application is active"
          action={() => api.admin.partners.decideClient(id, 'approve')}
        />
      ) : null}
      <ConfirmDialog
        trigger="Stop application"
        triggerLabel={`Stop application ${name}`}
        triggerVariant="outline"
        title={`Stop ${name}`}
        description="The application loses access for all people. It cannot start again."
        confirm="Stop"
        confirmPending="Stopping…"
        danger
        done="The application is stopped"
        action={() => api.admin.partners.decideClient(id, 'stop')}
      />
    </div>
  );
}

export function ShareActions({
  id,
  name,
  share,
  canApprove,
}: {
  id: string;
  name: string;
  share: string;
  canApprove: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {canApprove ? (
        <ConfirmDialog
          trigger="Approve share"
          triggerLabel={`Approve share ${share} for ${name}`}
          title={`Approve ${share} for ${name}`}
          description="New payments use this share. Older payments keep their share."
          confirm="Approve share"
          confirmPending="Approving…"
          done="The share is approved"
          action={() => api.admin.partners.approveShare(id)}
        />
      ) : null}
      <ConfirmDialog
        trigger="Cancel share"
        triggerLabel={`Cancel share ${share} for ${name}`}
        triggerVariant="outline"
        title={`Cancel ${share} for ${name}`}
        description="The current share stays."
        confirm="Cancel this share"
        confirmPending="Cancelling…"
        danger
        done="The share is cancelled"
        action={() => api.admin.partners.cancelShare(id)}
      />
    </div>
  );
}
