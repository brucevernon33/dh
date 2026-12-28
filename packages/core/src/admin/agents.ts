import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { agentScore } from '../agents/common.ts';
import { stopAgentNow } from '../agents/shared.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { becomeSystem } from '../money/shared.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { closeReports } from './moderation.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { agentOffers, agentOrders, agents, users } = schema;

export const listAgents = (db: Db, identity: ActorIdentity, input: PageInput) =>
  asAdmin(db, identity, 'moderation.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: agents.id,
        name: agents.name,
        description: agents.description,
        ownerName: users.name,
        countryCode: agents.countryCode,
        isSeller: sql<boolean>`${agents.endpointUrl} is not null`,
        status: agents.status,
        stopReason: agents.stopReason,
        testStatus: agents.testStatus,
        completed: sql<number>`(select r.completed from app.agent_results(${agents.id}) r)`,
        successful: sql<number>`(select r.successful from app.agent_results(${agents.id}) r)`,
        createdAt: agents.createdAt,
      })
      .from(agents)
      .leftJoin(users, eq(users.id, agents.userId))
      .where(
        and(
          inScope(actor, 'moderation.read', agents.countryCode),
          before ? lt(agents.id, before) : undefined,
        ),
      )
      .orderBy(desc(agents.id))
      .limit(limit + 1);
    return toPage(
      rows.map(({ completed, successful, ...row }) => ({
        ...row,
        score: agentScore(completed, successful),
        canStop: row.status === 'active' && can(actor, 'content.delete', row),
      })),
      limit,
    );
  });
export type AdminAgent = Awaited<ReturnType<typeof listAgents>>['items'][number];

/** Stops an agent immediately (rules 17.4 and 17.5). The money that it did not use goes back. */
export const stopAgent = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'content.delete', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(agents).where(eq(agents.id, input.id))
      : [];
    if (!found || !can(actor, 'moderation.read', found)) throw new NotFoundError();
    if (!can(actor, 'content.delete', found)) throw new ForbiddenError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'agent.stopped',
      targetType: 'agent',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    const item = { type: 'agent', id: found.id } as const;
    await closeReports(tx, actor, item, { isAccepted: true, decision: reason });
    await becomeSystem(tx);
    if (!(await stopAgentNow(tx, found.id, reason))) {
      throw new ConflictError('This agent is stopped.');
    }
    await enqueue(tx, {
      topic: 'agent.stopped',
      payload: { userId: found.userId, agentId: found.id },
      idempotencyKey: `agent.stopped:${found.id}`,
    });
    return { id: found.id };
  });

/** The sales that passed. An administrator can hold their money before the payout. */
export const listAgentSales = (db: Db, identity: ActorIdentity, input: PageInput) =>
  asAdmin(db, identity, 'payments.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: agentOrders.id,
        offerTitle: agentOffers.title,
        sellerAgent: sql<string>`app.agent_name(${agentOrders.sellerAgentId})`,
        buyerAgent: sql<string>`app.agent_name(${agentOrders.buyerAgentId})`,
        sellerUserId: agentOrders.sellerUserId,
        countryCode: agentOrders.countryCode,
        price: agentOrders.price,
        commission: agentOrders.commission,
        currency: agentOrders.currency,
        onHold: agentOrders.onHold,
        payoutId: agentOrders.payoutId,
        endedAt: agentOrders.endedAt,
      })
      .from(agentOrders)
      .leftJoin(agentOffers, eq(agentOffers.id, agentOrders.offerId))
      .where(
        and(
          eq(agentOrders.status, 'passed'),
          inScope(actor, 'payments.read', agentOrders.countryCode),
          before ? lt(agentOrders.id, before) : undefined,
        ),
      )
      .orderBy(desc(agentOrders.id))
      .limit(limit + 1);
    return toPage(
      rows.map(({ sellerUserId, payoutId, ...row }) => ({
        ...row,
        isInPayout: payoutId !== null,
        canHold:
          payoutId === null && sellerUserId !== actor.userId && can(actor, 'payments.manage', row),
      })),
      limit,
    );
  });
export type AdminAgentSale = Awaited<ReturnType<typeof listAgentSales>>['items'][number];

/** Holds or releases the money of a sale. A payout does not include a sale on hold. */
export const holdAgentSale = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isHeld: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(agentOrders).where(eq(agentOrders.id, input.id))
      : [];
    if (!found || !can(actor, 'payments.read', found)) throw new NotFoundError();
    if (!can(actor, 'payments.manage', found)) throw new ForbiddenError();
    if (found.sellerUserId === actor.userId) {
      throw new ForbiddenError('You cannot change your own sale.');
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: input.isHeld ? 'agent.order_held' : 'agent.order_released',
      targetType: 'agent',
      targetId: found.sellerAgentId,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await becomeSystem(tx);
    const changed = await tx
      .update(agentOrders)
      .set({ onHold: input.isHeld })
      .where(
        and(
          eq(agentOrders.id, found.id),
          eq(agentOrders.status, 'passed'),
          isNull(agentOrders.payoutId),
          sql`${agentOrders.onHold} <> ${input.isHeld}`,
        ),
      )
      .returning({ id: agentOrders.id });
    if (changed.length === 0) throw new ConflictError('This change is not possible now.');
    return { id: found.id };
  });
