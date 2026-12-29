import { type Db, schema, type Tx, withContext } from '@dh/db';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from '../uuid.ts';

const { outboxEvents } = schema;

export type OutboxTopic =
  | 'user.suspended'
  | 'user.restored'
  | 'user.warned'
  | 'country.checked'
  | 'role.granted'
  | 'role.revoked'
  | 'country.updated'
  | 'organisation.created'
  | 'organisation.invited'
  | 'organisation.resolved'
  | 'need.submitted'
  | 'need.published'
  | 'need.returned'
  | 'need.closed'
  | 'search.matched'
  | 'opportunity.created'
  | 'opportunity.consented'
  | 'opportunity.stopped'
  | 'opportunity.requested'
  | 'opportunity.accepted'
  | 'opportunity.refused'
  | 'opportunity.closed'
  | 'referral.sent'
  | 'referral.consented'
  | 'referral.consent_removed'
  | 'referral.accepted'
  | 'referral.started'
  | 'referral.succeeded'
  | 'referral.rejected'
  | 'referral.expired'
  | 'dispute.opened'
  | 'dispute.resolved'
  | 'review.created'
  | 'review.changed'
  | 'need.hidden'
  | 'owner.changed'
  | 'need.restored'
  | 'item.removed'
  | 'item.restored'
  | 'appeal.resolved'
  | 'report.resolved'
  | 'privacy.resolved'
  | 'sign_up.approved'
  | 'partner.resolved'
  | 'plan.ending'
  | 'plan.renewal_failed'
  | 'plan.renewal_stopped'
  | 'reward.available'
  | 'reward.hold_ending'
  | 'reward.returned'
  | 'refund.sent'
  | 'payout.sent'
  | 'promotion.won'
  | 'promotion.lost'
  | 'agent.offer_changed'
  | 'agent.order_changed'
  | 'agent.approval_needed'
  | 'agent.tested'
  | 'agent.stopped';

/** The length of each queue, and the age of its oldest item in seconds (rule 20.19). */
export const readQueues = (db: Db) =>
  withContext(db, 'system', async (tx) => {
    const { rows } = await tx.execute<{ queue: string; length: number; age: number }>(sql`
      select queue, count(created_at)::int as length,
        coalesce(extract(epoch from now() - min(created_at)), 0)::int as age
      from (values ('events'), ('webhooks'), ('refunds'), ('payouts')) names (queue)
      left join (
        select 'events' as queue, created_at from outbox_events where published_at is null
        union all
        select 'webhooks', created_at from webhook_deliveries where status = 'pending'
        union all
        select 'refunds', created_at from refunds where status = 'pending'
        union all
        select 'payouts', created_at from payouts where status = 'pending'
      ) items using (queue)
      group by queue order by queue`);
    return rows;
  });

/** The payload contains ids and codes only. It must not contain contact data. */
export type NewOutboxEvent = {
  topic: OutboxTopic;
  payload: Record<string, string | number | boolean | null>;
  idempotencyKey: string;
};

export type OutboxEvent = {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
};

/** Saves an event in the transaction of the state change. */
export async function enqueue(tx: Tx, event: NewOutboxEvent): Promise<void> {
  await tx.insert(outboxEvents).values({ id: uuidv7(), ...event });
}

export type PublishOptions = {
  limit?: number;
  onFailure?: (event: OutboxEvent, error: unknown) => void;
};

/**
 * Sends the oldest events to `publish` and marks them. Two workers never get the same row,
 * because of `FOR UPDATE SKIP LOCKED`. Delivery is at least once: if the process stops before the
 * commit, the events go out again. The consumer must use the idempotency key.
 */
export function publishPending(
  db: Db,
  publish: (event: OutboxEvent, tx: Tx) => Promise<void>,
  { limit = 100, onFailure }: PublishOptions = {},
): Promise<{ published: number; failed: number }> {
  return withContext(db, 'system', async (tx) => {
    const events = await tx
      .select({
        id: outboxEvents.id,
        topic: outboxEvents.topic,
        payload: outboxEvents.payload,
        idempotencyKey: outboxEvents.idempotencyKey,
      })
      .from(outboxEvents)
      .where(isNull(outboxEvents.publishedAt))
      .orderBy(asc(outboxEvents.id))
      .limit(limit)
      .for('update', { skipLocked: true });

    let failed = 0;
    for (const event of events) {
      try {
        // A savepoint. An error of one event does not stop the others.
        await tx.transaction(async (savepoint) => {
          await publish(event, savepoint as Tx);
          await savepoint
            .update(outboxEvents)
            .set({ publishedAt: new Date() })
            .where(eq(outboxEvents.id, event.id));
        });
      } catch (error) {
        failed += 1;
        onFailure?.(event, error);
      }
    }
    return { published: events.length - failed, failed };
  });
}
