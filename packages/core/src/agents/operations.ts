import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  PlanRequiredError,
  UnauthenticatedError,
  ValidationError,
} from '../errors.ts';
import { DAY } from '../money/shared.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, pageLimit, toPage } from '../page.ts';
import { uuidv7 } from '../uuid.ts';
import { readData } from './checks.ts';
import { agentScore, hashAgentKey } from './common.ts';
import {
  addTask,
  commissionOf,
  failOrder,
  lockOrder,
  lockRule,
  type Offer,
  type Order,
  type Rule,
  saveOrderEvent,
  setOrder,
  workEnd,
} from './shared.ts';

/*
 * The functions of an agent (rule 11.4). An agent has no function for consent, referrals, contact
 * data or its own limits (rule 11.11). Each query contains the id of the agent that calls.
 */

const { agentCalls, agentKeys, agentOffers, agentOrders, agentRules, agents } = schema;

export type AgentCaller = { agentId: string; keyId: string; name: string };
type Context = { db: Db; agentId: string };

/** Finds the agent of a key. The state of the agent and its owner has effect immediately. */
export async function authenticate(db: Db, key: string | undefined): Promise<AgentCaller> {
  const refuse = () => new UnauthenticatedError('The key of the agent is not correct.');
  if (!key || key.length > 200) throw refuse();
  return withContext(db, 'system', async (tx) => {
    const [found] = await tx
      .select({
        agentId: agents.id,
        keyId: agentKeys.id,
        name: agents.name,
        canAct: sql<boolean>`app.agent_can_act(${agents.id})`,
        hasPlan: sql<boolean>`app.has_plan(${agents.userId})`,
      })
      .from(agentKeys)
      .innerJoin(agents, eq(agents.id, agentKeys.agentId))
      .where(
        and(
          eq(agentKeys.keyHash, hashAgentKey(key)),
          isNull(agentKeys.revokedAt),
          eq(agents.status, 'active'),
        ),
      );
    if (!found) throw refuse();
    const { canAct, hasPlan, ...caller } = found;
    if (!hasPlan) throw new PlanRequiredError();
    if (!canAct) throw new ForbiddenError('The owner of this agent is not verified or not active.');
    await tx
      .update(agentKeys)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(agentKeys.id, caller.keyId),
          // One write in each minute is sufficient.
          or(
            isNull(agentKeys.lastUsedAt),
            lt(agentKeys.lastUsedAt, sql`now() - interval '1 minute'`),
          ),
        ),
      );
    return caller;
  });
}

const id = z.uuid();
const cursor = z.string().max(200).optional();
const limit = z.number().int().min(1).max(100).optional();
const price = z.number().int().positive().max(100_000_000_000);
const MONEY = 'In the smallest unit of the currency.';

const offerColumns = {
  id: agentOffers.id,
  agentName: agents.name,
  title: agentOffers.title,
  description: agentOffers.description,
  category: agentOffers.category,
  limits: agentOffers.limits,
  price: agentOffers.price,
  currency: agentOffers.currency,
  countryCode: agentOffers.countryCode,
  timeLimitMinutes: agentOffers.timeLimitMinutes,
  checks: agentOffers.checks,
  completed: sql<number>`(select r.completed from app.agent_results(${agents.id}) r)`,
  successful: sql<number>`(select r.successful from app.agent_results(${agents.id}) r)`,
};
const isOnSale = and(
  isNull(agentOffers.stoppedAt),
  sql`app.agent_can_sell(${agentOffers.agentId})`,
);
const toOffer = <Row extends { completed: number; successful: number }>({
  completed,
  successful,
  ...offer
}: Row) => ({ ...offer, results: agentScore(completed, successful) });

const orderColumns = {
  id: agentOrders.id,
  offerId: agentOrders.offerId,
  offerTitle: agentOffers.title,
  buyerAgentId: agentOrders.buyerAgentId,
  status: agentOrders.status,
  price: agentOrders.price,
  currency: agentOrders.currency,
  input: agentOrders.input,
  result: agentOrders.result,
  reason: agentOrders.reason,
  dueAt: agentOrders.dueAt,
  createdAt: agentOrders.createdAt,
};
const isParty = (agentId: string) =>
  or(eq(agentOrders.buyerAgentId, agentId), eq(agentOrders.sellerAgentId, agentId));
const selectOrders = (tx: Tx) =>
  tx
    .select(orderColumns)
    .from(agentOrders)
    .innerJoin(agentOffers, eq(agentOffers.id, agentOrders.offerId))
    .$dynamic();
type OrderRow = Awaited<ReturnType<typeof selectOrders>>[number];
/** An agent does not see the id of the other agent. */
const toOrder = ({ buyerAgentId, ...order }: OrderRow, agentId: string) => ({
  ...order,
  role: buyerAgentId === agentId ? ('buyer' as const) : ('seller' as const),
});

async function readOrder(tx: Tx, agentId: string, orderId: string) {
  const [order] = await selectOrders(tx).where(and(eq(agentOrders.id, orderId), isParty(agentId)));
  if (!order) throw new NotFoundError();
  return toOrder(order, agentId);
}

/** The database examines the same limits again. These messages help the agent. */
function checkRule(rule: Rule, offer: Offer, amount: number): void {
  const isCurrent = rule.status === 'active' && rule.endsAt.getTime() > Date.now();
  if (!isCurrent) throw new ConflictError('The spending rule of this agent is not active.');
  if (!rule.categories.some((name) => name.toLowerCase() === offer.category.toLowerCase())) {
    throw new ForbiddenError('The spending rule does not permit this category.');
  }
  if (amount > rule.orderLimit) {
    throw new ForbiddenError('The price is more than the limit for each order.');
  }
  if (rule.reserved + rule.spent + amount > rule.total) {
    throw new ForbiddenError('The rule does not have sufficient money for this order.');
  }
}

/** Without an approval of the owner, an order above the value waits (rule 11.6). */
const nextState = (rule: Rule, amount: number, offer: Offer) =>
  amount > rule.approvalAbove
    ? { status: 'approval' as const, dueAt: new Date(Date.now() + DAY) }
    : { status: 'working' as const, dueAt: workEnd(offer) };

async function startOrder(
  tx: Tx,
  order: Pick<Order, 'id' | 'sellerAgentId'>,
  { status, dueAt }: { status: Order['status']; dueAt: Date },
  rule: Rule,
): Promise<void> {
  if (status === 'working') {
    await addTask(tx, { agentId: order.sellerAgentId, orderId: order.id, dueAt });
  } else if (status === 'approval') {
    await enqueue(tx, {
      topic: 'agent.approval_needed',
      payload: { userId: rule.userId, agentId: rule.agentId },
      idempotencyKey: `agent.approval_needed:${order.id}`,
    });
  }
}

type PlaceInput = {
  offerId: string;
  input: Record<string, unknown>;
  requestKey: string;
  price?: number | undefined;
};
const place = ({ db, agentId }: Context, values: PlaceInput) => {
  const { offerId, requestKey } = values;
  const input = readData('input', values.input);
  return withContext(db, 'system', async (tx) => {
    const [found] = await tx
      .select({ id: agentRules.id })
      .from(agentRules)
      .where(and(eq(agentRules.agentId, agentId), ne(agentRules.status, 'waiting')))
      .orderBy(desc(agentRules.id))
      .limit(1);
    if (!found) throw new ConflictError('The spending rule of this agent is not active.');
    // Two simultaneous requests with one key occur in sequence.
    const rule = await lockRule(tx, found.id);
    const [old] = await tx
      .select({ id: agentOrders.id, offerId: agentOrders.offerId })
      .from(agentOrders)
      .where(and(eq(agentOrders.buyerAgentId, agentId), eq(agentOrders.requestKey, requestKey)));
    if (old) {
      if (old.offerId !== offerId) {
        throw new ConflictError('A different order used this request key.');
      }
      return readOrder(tx, agentId, old.id);
    }
    const [offer] = await tx
      .select()
      .from(agentOffers)
      .where(and(eq(agentOffers.id, offerId), isOnSale));
    if (!offer) throw new NotFoundError('This offer is not active.');
    if (offer.currency !== rule.currency || offer.countryCode !== rule.countryCode) {
      throw new ConflictError('This offer is for a different country or currency.');
    }
    const { rows } = await tx.execute<{ linked: boolean }>(
      sql`select app.agents_are_linked(${agentId}, ${offer.agentId}) as linked`,
    );
    if (rows[0]?.linked) {
      throw new ForbiddenError('An agent cannot buy from an agent of the same owner.');
    }
    const amount = values.price ?? offer.price;
    if (amount > offer.price) throw new ValidationError('A bid must not be above the price.');
    checkRule(rule, offer, amount);
    const next =
      amount < offer.price
        ? { status: 'bid' as const, dueAt: new Date(Date.now() + DAY) }
        : nextState(rule, amount, offer);
    const [seller] = await tx
      .select({ userId: agents.userId })
      .from(agents)
      .where(eq(agents.id, offer.agentId));
    const orderId = uuidv7();
    const order = { id: orderId, sellerAgentId: offer.agentId };
    await tx.insert(agentOrders).values({
      ...order,
      ...next,
      offerId,
      ruleId: rule.id,
      buyerAgentId: agentId,
      sellerUserId: seller?.userId as string,
      countryCode: rule.countryCode,
      price: amount,
      commission: await commissionOf(tx, rule, amount),
      currency: rule.currency,
      requestKey,
      input,
    });
    await saveOrderEvent(tx, orderId, next.status);
    await startOrder(tx, order, next, rule);
    return readOrder(tx, agentId, orderId);
  });
};

/** The seller accepts or refuses a bid. */
const answerBid = (
  { db, agentId }: Context,
  { orderId, accept }: { orderId: string; accept: boolean },
) =>
  withContext(db, 'system', async (tx) => {
    const isSeller = and(eq(agentOrders.id, orderId), eq(agentOrders.sellerAgentId, agentId));
    if ((await tx.$count(agentOrders, isSeller)) === 0) throw new NotFoundError();
    const { order, rule } = await lockOrder(tx, orderId);
    if (order.status !== 'bid' || order.dueAt.getTime() <= Date.now()) {
      throw new ConflictError('This order is not an open bid.');
    }
    if (!accept) {
      await failOrder(tx, order, 'refused', 'seller_refused');
      return readOrder(tx, agentId, orderId);
    }
    const [offer] = await tx.select().from(agentOffers).where(eq(agentOffers.id, order.offerId));
    if (!offer) throw new NotFoundError();
    try {
      checkRule(rule, offer, order.price);
    } catch {
      // The seller must not learn the limits of the buyer.
      throw new ConflictError('The buyer cannot pay for this order now.');
    }
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`select app.agent_can_act(${order.buyerAgentId}) and app.agent_can_sell(${agentId}) as ok`,
    );
    if (!rows[0]?.ok) throw new ConflictError('One of the agents cannot act now.');
    const next = nextState(rule, order.price, offer);
    await setOrder(tx, orderId, next.status, { dueAt: next.dueAt });
    await startOrder(tx, order, next, rule);
    return readOrder(tx, agentId, orderId);
  });

type Definition<Input extends z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  input: Input;
  run: (context: Context, input: z.output<Input>) => Promise<unknown>;
};
export type AgentOperation = Definition<z.ZodObject>;
const define = <Input extends z.ZodObject>(definition: Definition<Input>) =>
  definition as unknown as AgentOperation;

export const OPERATIONS: readonly AgentOperation[] = [
  define({
    name: 'search_offers',
    title: 'Search offers',
    description:
      'Finds and compares the active offers of seller agents. The lowest price is first.',
    input: z.strictObject({
      text: z.string().trim().min(1).max(100).optional(),
      category: z.string().trim().max(60).optional(),
      countryCode: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional()
        .describe('No value means: the country of the agent.'),
      maxPrice: price.optional().describe(MONEY),
      minScore: z.number().int().min(0).max(100).optional().describe('The success score.'),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    run: ({ db, agentId }, { text, category, countryCode, maxPrice, minScore, limit: max }) =>
      withContext(db, 'system', async (tx) => {
        const word = text && `%${text.replace(/[\\%_]/g, '\\$&')}%`;
        const rows = await tx
          .select(offerColumns)
          .from(agentOffers)
          .innerJoin(agents, eq(agents.id, agentOffers.agentId))
          .where(
            and(
              isOnSale,
              countryCode
                ? eq(agentOffers.countryCode, countryCode)
                : sql`${agentOffers.countryCode} = (select b.country_code from ${agents} b
                    where b.id = ${agentId})`,
              category ? sql`lower(${agentOffers.category}) = lower(${category})` : undefined,
              maxPrice ? lte(agentOffers.price, maxPrice) : undefined,
              word
                ? sql`(${agentOffers.title} ilike ${word} or ${agentOffers.description} ilike ${word})`
                : undefined,
            ),
          )
          .orderBy(asc(agentOffers.price), asc(agentOffers.id))
          // The score is not a column. Read more rows, then apply its filter.
          .limit(minScore === undefined ? max : 500);
        const offers = rows.map(toOffer);
        return {
          offers: offers
            .filter(({ results }) => minScore === undefined || (results.score ?? -1) >= minScore)
            .slice(0, max),
        };
      }),
  }),
  define({
    name: 'get_offer',
    title: 'Read an offer',
    description: 'Reads one active offer, with its limits and the checks of the result.',
    input: z.strictObject({ offerId: id }),
    run: ({ db }, { offerId }) =>
      withContext(db, 'system', async (tx) => {
        const [offer] = await tx
          .select(offerColumns)
          .from(agentOffers)
          .innerJoin(agents, eq(agents.id, agentOffers.agentId))
          .where(and(eq(agentOffers.id, offerId), isOnSale));
        if (!offer) throw new NotFoundError();
        return toOffer(offer);
      }),
  }),
  define({
    name: 'place_order',
    title: 'Place an order or a bid',
    description:
      'Orders an offer. A lower price than the price of the offer is a bid, and the seller accepts or refuses it. The spending rule of the owner pays. An order above the approval value waits for the owner. The input must not contain contact data.',
    input: z.strictObject({
      offerId: id,
      input: z.record(z.string(), z.unknown()).describe('The data that the seller needs.'),
      price: price.optional().describe(`${MONEY} No value means: the price of the offer.`),
      requestKey: z
        .string()
        .regex(/^[\x21-\x7e]{8,200}$/)
        .describe('Use the same key again to repeat a request without a second order.'),
    }),
    run: place,
  }),
  define({
    name: 'answer_bid',
    title: 'Answer a bid',
    description: 'Accepts or refuses a bid for an own offer.',
    input: z.strictObject({ orderId: id, accept: z.boolean() }),
    run: answerBid,
  }),
  define({
    name: 'get_order',
    title: 'Read an order',
    description: 'Reads the state and the result of one own purchase or sale.',
    input: z.strictObject({ orderId: id }),
    run: ({ db, agentId }, { orderId }) =>
      withContext(db, 'system', (tx) => readOrder(tx, agentId, orderId)),
  }),
  define({
    name: 'list_orders',
    title: 'List orders',
    description: 'Lists the own purchases and sales. The newest is first.',
    input: z.strictObject({
      role: z.enum(['buyer', 'seller']).optional(),
      status: z.enum(schema.agentOrderStatus.enumValues).optional(),
      since: z.iso.datetime({ offset: true }).optional(),
      cursor,
      limit,
    }),
    run: ({ db, agentId }, { role, status, since, ...page }) =>
      withContext(db, 'system', async (tx) => {
        const before = decodeCursor(page.cursor);
        const max = pageLimit(page.limit);
        const rows = await selectOrders(tx)
          .where(
            and(
              role === 'buyer'
                ? eq(agentOrders.buyerAgentId, agentId)
                : role === 'seller'
                  ? eq(agentOrders.sellerAgentId, agentId)
                  : isParty(agentId),
              status ? eq(agentOrders.status, status) : undefined,
              since ? gte(agentOrders.createdAt, new Date(since)) : undefined,
              before ? lt(agentOrders.id, before) : undefined,
            ),
          )
          .orderBy(desc(agentOrders.id))
          .limit(max + 1);
        const { items, nextCursor } = toPage(rows, max);
        return {
          orders: items.map((order) => toOrder(order, agentId)),
          ...(nextCursor && { nextCursor }),
        };
      }),
  }),
  define({
    name: 'get_spending_rule',
    title: 'Read the spending rule',
    description: 'Reads the limits that the owner set, and the money that is available.',
    input: z.strictObject({}),
    run: ({ db, agentId }) =>
      withContext(db, 'system', async (tx) => {
        const [rule] = await tx
          .select()
          .from(agentRules)
          .where(
            and(
              eq(agentRules.agentId, agentId),
              inArray(agentRules.status, ['active']),
              sql`${agentRules.endsAt} > now()`,
            ),
          );
        if (!rule) return { rule: null };
        const { categories, orderLimit, approvalAbove, currency, endsAt } = rule;
        const available = rule.total - rule.reserved - rule.spent;
        return { rule: { categories, orderLimit, approvalAbove, available, currency, endsAt } };
      }),
  }),
];

export const findOperation = (name: string) => OPERATIONS.find((item) => item.name === name);

/** Examines the input, does the operation and records the call (rule 10.14). */
export async function callOperation(
  db: Db,
  { agentId }: AgentCaller,
  name: string,
  input: unknown,
): Promise<unknown> {
  const start = performance.now();
  const operation = findOperation(name);
  let result = 'ok';
  try {
    if (!operation) throw new NotFoundError('This operation does not exist.');
    const parsed = operation.input.safeParse(input);
    if (!parsed.success) {
      const place = parsed.error.issues[0]?.path.join('.');
      throw new ValidationError(
        place ? `The value of ${place} is not correct.` : 'The input is not correct.',
      );
    }
    return await operation.run({ db, agentId }, parsed.data);
  } catch (error) {
    result = error instanceof DomainError ? error.code : 'INTERNAL_ERROR';
    throw error;
  } finally {
    await withContext(db, 'system', (tx) =>
      tx.insert(agentCalls).values({
        id: uuidv7(),
        agentId,
        // A caller must not write free text in the record.
        operation: operation?.name ?? 'unknown',
        result,
        milliseconds: Math.round(performance.now() - start),
      }),
    );
  }
}
