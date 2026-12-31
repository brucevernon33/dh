'use client';

import type { AdminRemoval, ErasureReason } from '@dh/api/client';
import { Field, Select } from '@dh/ui';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { erasureReasonNames } from '@/lib/text';

export function RemovalActions({
  removal: { id, kind, erasureReason, isErasureApproved, requestedByMe },
  name,
  canHide,
  canDelete,
}: {
  removal: Pick<
    AdminRemoval,
    'id' | 'kind' | 'erasureReason' | 'isErasureApproved' | 'requestedByMe'
  >;
  name: string;
  canHide: boolean;
  canDelete: boolean;
}) {
  return (
    <>
      {(kind === 'deleted' ? canDelete : canHide) ? (
        <ReasonDialog
          trigger="Restore"
          triggerLabel={`Restore ${name}`}
          title={`Restore ${name}`}
          description="The item becomes available again. Its author gets a message."
          confirm="Restore item"
          confirmPending="Restoring…"
          done="The item is available again"
          action={(reason) => api.admin.removals.restore(id, reason)}
        />
      ) : null}
      {kind === 'deleted' && canDelete && !erasureReason ? (
        <ReasonDialog
          trigger="Ask for erasure"
          triggerLabel={`Ask for erasure of ${name}`}
          triggerVariant="quiet"
          title={`Erase ${name}`}
          description="A second superadmin must approve this. You cannot get the data back after the erasure."
          confirm="Ask for erasure"
          confirmPending="Saving…"
          danger
          done="A second superadmin must approve the erasure"
          action={(reason, data) =>
            api.admin.removals.requestErasure(id, {
              erasureReason: data.get('erasureReason') as ErasureReason,
              reason,
            })
          }
        >
          <Field
            label="Legal basis"
            hint="Without a privacy request or illegal content, the data stays for 30 days."
          >
            <Select name="erasureReason" defaultValue="time">
              {Object.entries(erasureReasonNames).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </ReasonDialog>
      ) : null}
      {canDelete && erasureReason && !isErasureApproved && !requestedByMe ? (
        <ConfirmDialog
          trigger="Approve erasure"
          triggerLabel={`Approve erasure of ${name}`}
          triggerVariant="danger"
          title={`Erase ${name}`}
          description="The platform removes the text and the personal data. The money records and the audit log stay."
          statement="I examined the item. I know that the erasure is permanent."
          confirm="Approve erasure"
          confirmPending="Saving…"
          danger
          done="The erasure has an approval"
          action={() => api.admin.removals.approveErasure(id)}
        />
      ) : null}
    </>
  );
}
