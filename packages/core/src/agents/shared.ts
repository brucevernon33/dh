import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';
import { addRefund, forEachId, type Payment, post, share } from '../money/shared.ts';
import { enqueue } from '../outbox/index.ts';
import { uuidv7 } from '../uuid.ts';
import { type AgentData, examineResult } from './checks.ts';

/*
 * The money of the spending rules. The payments also use these functions. This file must not
 * import `../money/payments.ts`. The caller has the `system` context.
 */

const {
  agentKeys,
  agentOffers,
  agentOrders,
  agentRules,
  agents,
  agentTasks,
  countryPrices,
  payments,
  payouts,
} = schema;

export type Agent = typeof agents.$inferSelect;
export type Rule = typeof agentRules.$inferSelect;
export type Order = typeof agentOrders.$inferSelect;
export type Offer = typeof agentOffers.$inferSelect;

const MINUTE = 60_000;
/** The states that can still change. */
export const OPEN = ['bid', 'approval', 'working'] as const;

/** All changes of a rule and its orders occur in sequence. Lock the rule before its orders. */
export async function lockRule(tx: Tx, id: string): Promise<Rule> {
  const [rule] = await tx.select().from(agentRules).where(eq(agentRules.id, id)).for('update');
  if (!rule) throw new NotFoundError();
  return rule;
}

/** Locks the rule of an order, and reads the order after the lock. */
export async function lockOrder(tx: Tx, id: string): Promise<{ order: Order; rule: Rule }> {
  const read = () => tx.select().from(agentOrders).where(eq(agentOrders.id, id));
  const [found] = await read();
  if (!found) throw new NotFoundError();
  const rule = await lockRule(tx, found.ruleId);
  const [order] = await read();
  return { order: order as Order, rule };
}

/** Tells the marketplace. The event has no `userId`, thus it sends no email. */
export const saveOrderEvent = (tx: Tx, orderId: string, status: Order['status']) =>
  enqueue(tx, {
    topic: 'agent.order_changed',
    payload: { orderId, status },
    idempotencyKey: `agent.order_changed:${orderId}:${status}`,
  });

/** Changes the state of an order. The trigger of the database counts the money of the rule. */
export async function setOrder(
  tx: Tx,
  id: string,
  status: Order['status'],
  values: Partial<Pick<Order, 'reason' | 'result' | 'approvedBy' | 'dueAt'>> = {},
): Promise<void> {
  const isOpen = (OPEN as readonly string[]).includes(status);
  await tx
    .update(agentOrders)
    .set({ status, ...values, ...(!isOpen && { endedAt: new Date() }) })
    .where(eq(agentOrders.id, id));
  await saveOrderEvent(tx, id, status);
}

export const workEnd = ({ timeLimitMinutes }: Pick<Offer, 'timeLimitMinutes'>) =>
  new Date(Date.now() + timeLimitMinutes * MINUTE);

/** Gives the task to the worker, which sends it to the seller. */
export async function addTask(
  tx: Tx,
  { agentId, orderId, dueAt }: { agentId: string; orderId: string | null; dueAt: Date },
): Promise<void> {
  await tx.insert(agentTasks).values({ id: uuidv7(), agentId, orderId, dueAt });
}

const subjectOf = ({ id, countryCode, currency }: Payment) => ({
  paymentId: id,
  countryCode,
  currency,
});

/** The payment came. Returns `false` if the rule cannot start any more. */
export async function applyBudgetPayment(tx: Tx, payment: Payment): Promise<boolean> {
  const rule = await lockRule(tx, payment.ruleId as string);
  const [agent] = await tx.select().from(agents).where(eq(agents.id, rule.agentId));
  if (rule.status !== 'waiting' || rule.endsAt.getTime() <= Date.now()) return false;
  if (agent?.status !== 'active') return false;
  await tx.update(agentRules).set({ status: 'active' }).where(eq(agentRules.id, rule.id));
  await post(tx, subjectOf(payment), [
    ['provider', payment.amount],
    ['agent_budgets', -payment.amount],
  ]);
  return true;
}

/** Gives back the money that the agent did not use, after the last order ended (rule 11.7). */
async function settleRule(tx: Tx, id: string): Promise<void> {
  const rule = await lockRule(tx, id);
  if (rule.status !== 'ended' || rule.settledAt || rule.reserved > 0) return;
  const unused = rule.total - rule.spent;
  // A late payment has the state `refunded` or `pending`, and is not in this list.
  const [payment] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.ruleId, id), inArray(payments.status, ['paid', 'reversed'])))
    .for('update');
  if (payment && unused > 0) {
    if (payment.status === 'reversed') {
      // The bank gave this money back already.
      await post(tx, subjectOf(payment), [
        ['agent_budgets', unused],
        ['reversals', -unused],
      ]);
    } else {
      await addRefund(tx, {
        payment,
        amount: unused,
        reason: 'not_used',
        from: [['agent_budgets', unused]],
      });
      if (rule.spent === 0) {
        await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.id, payment.id));
      }
    }
  }
  await tx.update(agentRules).set({ settledAt: new Date() }).where(eq(agentRules.id, id));
}

/**
 * Stops the spending immediately. An order that waits ends. A seller that works can complete its
 * order, and the money that is not used goes back after that.
 */
export async function endRule(tx: Tx, id: string): Promise<void> {
  const rule = await lockRule(tx, id);
  if (rule.status !== 'ended') {
    await tx
      .update(agentRules)
      .set({ status: 'ended', endedAt: new Date() })
      .where(eq(agentRules.id, id));
    const waiting = await tx
      .select({ id: agentOrders.id })
      .from(agentOrders)
      .where(and(eq(agentOrders.ruleId, id), inArray(agentOrders.status, ['bid', 'approval'])));
    for (const order of waiting)
      await setOrder(tx, order.id, 'cancelled', { reason: 'rule_ended' });
  }
  await settleRule(tx, id);
}

/** Ends an order without a sale. The money goes back to the rule. The caller holds the lock. */
export async function failOrder(
  tx: Tx,
  order: Order,
  status: 'failed' | 'expired' | 'refused' | 'cancelled',
  reason: string,
  result?: AgentData,
): Promise<void> {
  await setOrder(tx, order.id, status, { reason, ...(result && { result }) });
  await tx
    .update(agentTasks)
    .set({ status: 'failed', outcome: reason })
    .where(and(eq(agentTasks.orderId, order.id), inArray(agentTasks.status, ['pending', 'sent'])));
  await settleRule(tx, order.ruleId);
}

/**
 * Examines the result of the seller. Only a pass releases the money, less the commission (rules
 * 11.8 to 11.10). A second result of one order has no effect.
 */
export async function completeOrder(tx: Tx, id: string, result: AgentData): Promise<void> {
  const { order, rule } = await lockOrder(tx, id);
  if (order.status !== 'working') return;
  if (order.dueAt.getTime() <= Date.now()) return failOrder(tx, order, 'expired', 'too_late');
  const [offer] = await tx.select().from(agentOffers).where(eq(agentOffers.id, order.offerId));
  const problem = examineResult((offer as Offer).checks, result);
  if (problem) return failOrder(tx, order, 'failed', problem, result);
  await setOrder(tx, id, 'passed', { result });
  const [payment] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.ruleId, rule.id), eq(payments.status, 'paid')));
  if (!payment) throw new Error(`The rule ${rule.id} has no payment.`);
  await post(tx, { ...subjectOf(payment), userId: order.sellerUserId }, [
    ['agent_budgets', order.price],
    ['referrer_payable', order.commission - order.price],
    ['commission_income', -order.commission],
  ]);
  await settleRule(tx, rule.id);
}

/** The commission of the country of the rule, at the time when the rule started (rule 11.10). */
export async function commissionOf(tx: Tx, rule: Rule, price: number): Promise<number> {
  const [row] = await tx
    .select({ bps: countryPrices.commissionBps })
    .from(countryPrices)
    .where(eq(countryPrices.id, rule.priceId));
  if (!row) throw new NotFoundError();
  return share(price, row.bps);
}

/** The bank took the money of a rule back. The seller gets nothing until a person examines it. */
export async function reverseBudget(tx: Tx, ruleId: string): Promise<void> {
  await lockRule(tx, ruleId);
  const working = await tx
    .select()
    .from(agentOrders)
    .where(and(eq(agentOrders.ruleId, ruleId), eq(agentOrders.status, 'working')));
  for (const order of working) await failOrder(tx, order, 'failed', 'payment_reversed');
  await endRule(tx, ruleId);
  const passed = await tx
    .update(agentOrders)
    .set({ onHold: true })
    .where(and(eq(agentOrders.ruleId, ruleId), eq(agentOrders.status, 'passed')))
    .returning({ payoutId: agentOrders.payoutId });
  const ids = passed.flatMap(({ payoutId }) => payoutId ?? []);
  if (ids.length > 0) {
    await tx
      .update(payouts)
      .set({ onHold: true })
      .where(and(eq(payouts.status, 'pending'), inArray(payouts.id, ids)));
  }
}

/** Stops an agent, its keys, offers and rule, and each order that it did not complete. */
export async function stopAgentNow(tx: Tx, id: string, reason: string | null): Promise<boolean> {
  const now = new Date();
  const stopped = await tx
    .update(agents)
    .set({ status: 'stopped', stoppedAt: now, stopReason: reason })
    .where(and(eq(agents.id, id), eq(agents.status, 'active')))
    .returning({ id: agents.id });
  if (stopped.length === 0) return false;
  await tx
    .update(agentKeys)
    .set({ revokedAt: now })
    .where(and(eq(agentKeys.agentId, id), isNull(agentKeys.revokedAt)));
  const offers = await tx
    .update(agentOffers)
    .set({ stoppedAt: now })
    .where(and(eq(agentOffers.agentId, id), isNull(agentOffers.stoppedAt)))
    .returning({ id: agentOffers.id });
  for (const offer of offers) await saveOfferEvent(tx, offer.id, 'stopped');
  await tx
    .update(agentTasks)
    .set({ status: 'failed', outcome: 'agent_stopped' })
    .where(
      and(
        eq(agentTasks.agentId, id),
        isNull(agentTasks.orderId),
        inArray(agentTasks.status, ['pending', 'sent']),
      ),
    );

  const rules = await tx
    .select({ id: agentRules.id })
    .from(agentRules)
    .where(and(eq(agentRules.agentId, id), isNull(agentRules.settledAt)));
  for (const rule of rules) await endRule(tx, rule.id);
  // The same sequence of the locks in each transaction prevents a deadlock.
  const sales = await tx
    .select({ id: agentOrders.id })
    .from(agentOrders)
    .where(and(eq(agentOrders.sellerAgentId, id), inArray(agentOrders.status, OPEN)))
    .orderBy(asc(agentOrders.ruleId), asc(agentOrders.id));
  for (const sale of sales) {
    const { order } = await lockOrder(tx, sale.id);
    if (order.endedAt) continue;
    const status = { bid: 'refused', approval: 'cancelled' } as const;
    await failOrder(tx, order, status[order.status as 'bid'] ?? 'failed', 'seller_stopped');
  }
  return true;
}

export const saveOfferEvent = (tx: Tx, offerId: string, state: 'active' | 'stopped' | 'erased') =>
  enqueue(tx, {
    topic: 'agent.offer_changed',
    payload: { offerId, state },
    idempotencyKey: `agent.offer_changed:${offerId}:${state}`,
  });

/** Ends the orders that got no answer in time, and the rules whose time is over. For the worker. */
export async function closeDue(
  db: Db,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  const due = await withContext(db, 'system', async (tx) => ({
    orders: await tx
      .select({ id: agentOrders.id })
      .from(agentOrders)
      .where(and(inArray(agentOrders.status, OPEN), lte(agentOrders.dueAt, sql`now()`)))
      .orderBy(asc(agentOrders.dueAt))
      .limit(limit),
    rules: await tx
      .select({ id: agentRules.id })
      .from(agentRules)
      .innerJoin(agents, eq(agents.id, agentRules.agentId))
      .innerJoin(schema.users, eq(schema.users.id, agentRules.userId))
      .where(
        and(
          isNull(agentRules.settledAt),
          sql`case ${agentRules.status}
            when 'ended' then ${agentRules.reserved} = 0
            -- Nobody paid the rule.
            when 'waiting' then ${agentRules.createdAt} <= now() - interval '1 day'
            else ${agentRules.endsAt} <= now() or ${schema.users.status} = 'deleted' end`,
        ),
      )
      .orderBy(asc(agentRules.endsAt))
      .limit(limit),
  }));
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  const orders = await forEachId(
    db,
    ids(due.orders),
    async (tx, id) => {
      const { order } = await lockOrder(tx, id);
      if (order.endedAt || order.dueAt.getTime() > Date.now()) return false;
      const reason = order.status === 'working' ? 'too_late' : 'no_answer';
      await failOrder(tx, order, 'expired', reason);
      return true;
    },
    onError,
  );
  const rules = await forEachId(
    db,
    ids(due.rules),
    async (tx, id) => {
      await endRule(tx, id);
      return true;
    },
    onError,
  );
  return orders + rules;
}
