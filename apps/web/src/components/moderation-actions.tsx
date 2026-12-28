'use client';

import type { ItemType } from '@dh/api/client';
import Link from 'next/link';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

/** Hides or deletes an item. The API examines the permission again. */
export function RemoveActions({
  type,
  id,
  name,
  canHide,
  canDelete,
}: {
  type: ItemType;
  id: string;
  name: string;
  canHide: boolean;
  canDelete: boolean;
}) {
  if (type === 'agent') {
    return canDelete ? (
      <Link href="/admin/agents" className="text-link">
        Stop it on the page Agents
      </Link>
    ) : null;
  }
  return (
    <>
      {canHide && (type === 'need' || type === 'review' || type === 'opportunity') ? (
        <ReasonDialog
          trigger="Hide"
          triggerLabel={`Hide ${name}`}
          title={`Hide ${name}`}
          description="Other persons do not see it. The author sees the reason and can appeal."
          hint="The author and the audit log get this text. Do not write contact data."
          confirm="Hide item"
          confirmPending="Hiding…"
          done="The item is hidden"
          action={(reason) => api.admin.removals.create({ type, id, kind: 'hidden', reason })}
        />
      ) : null}
      {canDelete ? (
        <ReasonDialog
          trigger="Delete"
          triggerLabel={`Delete ${name}`}
          triggerVariant="quiet"
          title={`Delete ${name}`}
          description="You can restore it. A permanent erasure needs two superadmins."
          hint="The author and the audit log get this text. Do not write contact data."
          confirm="Delete item"
          confirmPending="Deleting…"
          danger
          done="The item is deleted"
          action={(reason) => api.admin.removals.create({ type, id, kind: 'deleted', reason })}
        />
      ) : null}
    </>
  );
}
