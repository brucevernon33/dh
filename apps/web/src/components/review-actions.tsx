'use client';

import type { Review } from '@dh/api/client';
import { ReasonDialog } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';

/** Only the person or organisation that the review is about sees these actions. */
export function ReviewActions({ id, permissions }: Pick<Review, 'id' | 'permissions'>) {
  if (!permissions.reply && !permissions.appeal) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {permissions.reply ? (
        <ReasonDialog
          trigger="Reply"
          triggerLabel="Reply to this review"
          title="Reply to this review"
          description="All members can read your reply. You cannot change it."
          label="Reply"
          hint="Do not write an email address or a phone number."
          confirm="Send reply"
          confirmPending="Sending…"
          done="Your reply is public"
          action={(reply) => api.reviews.reply(id, reply)}
        />
      ) : null}
      {permissions.appeal ? (
        <ReasonDialog
          trigger="Appeal"
          triggerLabel="Appeal against this review"
          triggerVariant="quiet"
          title="Appeal against this review"
          description="An administrator examines the review. It stays public until the decision."
          hint="Do not write an email address or a phone number."
          confirm="Send appeal"
          confirmPending="Sending…"
          done="An administrator will examine the review"
          action={(reason) => api.reviews.appeal(id, reason)}
        />
      ) : null}
    </div>
  );
}
