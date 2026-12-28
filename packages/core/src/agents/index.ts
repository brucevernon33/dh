import { randomBytes } from 'node:crypto';
import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, desc, eq, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { type AuditAction, record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { requirePlan } from '../money/access.ts';
import { type Checkout, findOrAdd, openCheckout } from '../money/payments.ts';
import type { PaymentProvider, PaymentProviders } from '../money/provider.ts';
import { becomeSystem, DAY, lockPerson, readPrices } from '../money/shared.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { type AddressOptions, checkUrl, makeSecret } from '../partners/webhooks.ts';
import { publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { type AgentCheckInput, readChecks } from './checks.ts';
import { agentScore, hashAgentKey } from './common.ts';
import {
  type Agent,
  addTask,
  endRule,
  failOrder,
  lockOrder,
  lockRule,
  saveOfferEvent,
  setOrder,
  stopAgentNow,
  workEnd,
} from './shared.ts';

/*
 * The functions of the owner of an agent. `operations.ts` has the functions of the agent itself.
 * docs/architecture/step-7-agents-promotions.md explains the rules.
 */

const {
  agentCalls,
  agentKeys,
  agentOffers,
  agentOrders,
  agentRules,
  agents,
  agentTasks,
  countries,
  organisationMembers,
  organisations,
  users,
} = schema;

const HOUR = 3_600_000;
const KEY_PREFIX = 'agt_';
const MAX_AGENTS = 20;
const MAX_KEYS = 5;
const MAX_OFFERS = 50;
const MAX_CATEGORIES = 20;
const MAX_AMOUNT = 100_000_000_000;
export const LONGEST_RULE_DAYS = 60;
const TEST_WAIT = HOUR;

const isAmount = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT;

const save = (
  tx: Tx,
  userId: string,
  action: Extract<AuditAction, `agent.${string}`>,
  { id, countryCode }: Pick<Agent, 'id' | 'countryCode'>,
  meta: RequestMeta,
) =>
  record(tx, {
    actorUserId: userId,
    action,
    targetType: 'agent',
    targetId: id,
    countryCode,
    requestId: meta.requestId,
  });

/** Row-level security also shows an agent to an administrator. Only the owner can change it. */
async function readOwn(tx: Tx, id: string): Promise<Agent> {
  const [agent] = isUuid(id)
    ? await tx
        .select()
        .from(agents)
        .where(and(eq(agents.id, id), sql`app.controls_agent(${agents.id})`))
    : [];
  if (!agent) throw new NotFoundError();
  return agent;
}
/** Also for a buyer of the organisation. A buyer pays the limits, and changes nothing else. */
async function readFunded(tx: Tx, id: string): Promise<Agent> {
  const [agent] = isUuid(id)
    ? await tx
        .select()
        .from(agents)
        .where(and(eq(agents.id, id), sql`app.funds_agent(${agents.id})`))
    : [];
  if (!agent) throw new NotFoundError();
  return agent;
}
async function readActive(tx: Tx, id: string, read = readOwn): Promise<Agent> {
  const agent = await read(tx, id);
  if (agent.status !== 'active') throw new ConflictError('This agent is stopped.');
  return agent;
}

export type NewAgent = {
  name: string;
  description: string;
  organisationId?: string | undefined;
  /** The A2A address of a seller agent. */
  endpointUrl?: string | undefined;
};

/** The signature secret shows only one time. */
export async function create(
  db: Db,
  identity: ActorIdentity,
  input: NewAgent,
  meta: RequestMeta,
  options: AddressOptions = {},
): Promise<{ id: string; secret: string | null }> {
  const { userId } = identity;
  const name = publicText('name', input.name, { min: 3, max: 80 });
  const description = publicText('description', input.description, { min: 10, max: 1000 });
  const endpointUrl = input.endpointUrl ? checkUrl(input.endpointUrl, options).href : null;
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, userId);
    const [user] = await tx
      .select({ countryCode: users.countryCode, isVerified: users.phoneNumberVerified })
      .from(users)
      .where(eq(users.id, userId));
    if (!user?.isVerified) {
      throw new ForbiddenError('Verify your phone number first. An agent needs a verified owner.');
    }
    await requirePlan(tx, userId);
    let { countryCode } = user;
    const { organisationId = null } = input;
    if (organisationId !== null) {
      const [organisation] = isUuid(organisationId)
        ? await tx.select().from(organisations).where(eq(organisations.id, organisationId))
        : [];
      if (!organisation) throw new NotFoundError();
      countryCode = organisation.countryCode;
    }
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`select app.agent_owner_is_verified(${userId}, ${organisationId}) as ok`,
    );
    if (!rows[0]?.ok) {
      throw new ForbiddenError(
        'Only an owner or administrator of a verified organisation can add its agent.',
      );
    }
    const active = await tx.$count(
      agents,
      and(eq(agents.userId, userId), eq(agents.status, 'active')),
    );
    if (active >= MAX_AGENTS) throw new ConflictError('You have too many agents.');
    const id = uuidv7();
    const secret = endpointUrl && makeSecret();
    await save(tx, userId, 'agent.created', { id, countryCode }, meta);
    await becomeSystem(tx);
    await tx.insert(agents).values({
      id,
      userId,
      organisationId,
      countryCode,
      name,
      description,
      endpointUrl,
      secret,
      testStatus: endpointUrl ? 'waiting' : 'none',
    });
    if (endpointUrl) {
      await addTask(tx, { agentId: id, orderId: null, dueAt: new Date(Date.now() + TEST_WAIT) });
    }
    return { id, secret };
  });
}

/** Sends a new test task after a failure (rule 11.3). */
export function requestTest(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, identity.userId);
    const agent = await readActive(tx, id);
    if (agent.testStatus !== 'failed') {
      throw new ConflictError('A new test is possible only after a test that failed.');
    }
    await save(tx, identity.userId, 'agent.test_requested', agent, meta);
    await becomeSystem(tx);
    await tx.update(agents).set({ testStatus: 'waiting' }).where(eq(agents.id, id));
    await addTask(tx, { agentId: id, orderId: null, dueAt: new Date(Date.now() + TEST_WAIT) });
    return { id };
  });
}

/** Stops the agent immediately (rule 11.7). It cannot start again. */
export function stop(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const agent = await readActive(tx, id);
    await save(tx, identity.userId, 'agent.stopped', agent, meta);
    await becomeSystem(tx);
    if (!(await stopAgentNow(tx, id, null))) throw new ConflictError('This agent is stopped.');
    return { id };
  });
}

/** The key shows only one time. */
export function addKey(
  db: Db,
  identity: ActorIdentity,
  agentId: string,
  meta: RequestMeta,
): Promise<{ id: string; key: string }> {
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, identity.userId);
    const agent = await readActive(tx, agentId);
    const isActive = and(eq(agentKeys.agentId, agentId), isNull(agentKeys.revokedAt));
    if ((await tx.$count(agentKeys, isActive)) >= MAX_KEYS) {
      throw new ConflictError(`An agent can have ${MAX_KEYS} keys. Remove one first.`);
    }
    await save(tx, identity.userId, 'agent.key_added', agent, meta);
    await becomeSystem(tx);
    const id = uuidv7();
    const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    await tx
      .insert(agentKeys)
      .values({ id, agentId, keyHash: hashAgentKey(key), hint: key.slice(-4) });
    return { id, key };
  });
}

export function revokeKey(
  db: Db,
  identity: ActorIdentity,
  { agentId, keyId }: { agentId: string; keyId: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const agent = await readOwn(tx, agentId);
    if (!isUuid(keyId)) throw new NotFoundError();
    await save(tx, identity.userId, 'agent.key_revoked', agent, meta);
    await becomeSystem(tx);
    const [revoked] = await tx
      .update(agentKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(agentKeys.id, keyId), eq(agentKeys.agentId, agentId), isNull(agentKeys.revokedAt)),
      )
      .returning({ id: agentKeys.id });
    if (!revoked) throw new NotFoundError();
    return revoked;
  });
}

export type NewOffer = {
  title: string;
  description: string;
  category: string;
  limits: string;
  price: number;
  timeLimitMinutes: number;
  checks: AgentCheckInput[];
};

/** Adds an offer (rule 11.2). The terms do not change after that. */
export async function addOffer(
  db: Db,
  identity: ActorIdentity,
  { agentId, ...input }: NewOffer & { agentId: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const values = {
    title: publicText('title', input.title, { min: 5, max: 120 }),
    description: publicText('description', input.description, { min: 20, max: 3000 }),
    category: publicText('category', input.category, { min: 2, max: 60 }),
    limits: publicText('limits', input.limits, { min: 5, max: 1000 }),
    checks: readChecks(input.checks),
  };
  const { price, timeLimitMinutes } = input;
  if (!isAmount(price) || price === 0) throw new ValidationError('The price is not correct.');
  if (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 5 || timeLimitMinutes > 10_080) {
    throw new ValidationError('The time limit must be 5 minutes to 7 days.');
  }
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, identity.userId);
    const agent = await readActive(tx, agentId);
    await requireSeller(tx, agentId);
    const [country] = await tx
      .select({ currency: countries.currency })
      .from(countries)
      .where(eq(countries.code, agent.countryCode));
    if (!country) throw new NotFoundError();
    const active = and(eq(agentOffers.agentId, agentId), isNull(agentOffers.stoppedAt));
    if ((await tx.$count(agentOffers, active)) >= MAX_OFFERS) {
      throw new ConflictError('This agent has too many offers.');
    }
    await save(tx, identity.userId, 'agent.offer_added', agent, meta);
    await becomeSystem(tx);
    const id = uuidv7();
    await tx.insert(agentOffers).values({
      id,
      agentId,
      countryCode: agent.countryCode,
      currency: country.currency,
      price,
      timeLimitMinutes,
      ...values,
    });
    await saveOfferEvent(tx, id, 'active');
    return { id };
  });
}

async function requireSeller(tx: Tx, agentId: string): Promise<void> {
  const { rows } = await tx.execute<{ ok: boolean }>(
    sql`select app.agent_can_sell(${agentId}) as ok`,
  );
  if (!rows[0]?.ok) {
    throw new ConflictError('This agent cannot sell. It must pass the test, and you need a plan.');
  }
}

export function stopOffer(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const [offer] = isUuid(id)
      ? await tx.select().from(agentOffers).where(eq(agentOffers.id, id))
      : [];
    if (!offer) throw new NotFoundError();
    const agent = await readOwn(tx, offer.agentId);
    await save(tx, identity.userId, 'agent.offer_stopped', agent, meta);
    await becomeSystem(tx);
    const stopped = await tx
      .update(agentOffers)
      .set({ stoppedAt: new Date() })
      .where(and(eq(agentOffers.id, id), isNull(agentOffers.stoppedAt)))
      .returning({ id: agentOffers.id });
    if (stopped.length === 0) throw new ConflictError('This offer is stopped.');
    await saveOfferEvent(tx, id, 'stopped');
    return { id };
  });
}

export type NewRule = {
  agentId: string;
  categories: string[];
  orderLimit: number;
  total: number;
  approvalAbove: number;
  endsAt: Date;
};

/** Saves the limits of the owner, and opens the payment of the total (rules 10.13 and 11.5). */
export async function addRule(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  input: NewRule,
  meta: RequestMeta,
): Promise<Checkout> {
  const { agentId, orderLimit, total, approvalAbove, endsAt } = input;
  const { userId } = identity;
  const categories = [
    ...new Map(
      input.categories
        .map((text) => publicText('category', text, { min: 2, max: 60 }))
        .map((text) => [text.toLowerCase(), text]),
    ).values(),
  ];
  if (categories.length === 0 || categories.length > MAX_CATEGORIES) {
    throw new ValidationError(`Select 1 to ${MAX_CATEGORIES} categories.`);
  }
  if (![orderLimit, total, approvalAbove].every(isAmount) || orderLimit === 0) {
    throw new ValidationError('The limits are not correct.');
  }
  if (total < orderLimit) {
    throw new ValidationError('The total must not be less than the limit for each order.');
  }
  const wait = endsAt.getTime() - Date.now();
  if (!(wait >= HOUR && wait <= LONGEST_RULE_DAYS * DAY)) {
    throw new ValidationError(`The end must be 1 hour to ${LONGEST_RULE_DAYS} days from now.`);
  }
  const payment = await withActor(db, identity, async (tx) => {
    await lockPerson(tx, userId);
    const agent = await readActive(tx, agentId, readFunded);
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`select app.agent_can_act(${agentId}) as ok`,
    );
    if (!rows[0]?.ok) throw new ConflictError('This agent cannot act. You need a plan.');
    const [price] = await readPrices(tx, agent.countryCode);
    const [country] = await tx
      .select({ minimum: countries.providerMinimum })
      .from(countries)
      .where(eq(countries.code, agent.countryCode));
    if (!price || !country) throw new ConflictError('Payments are not possible in this country.');
    if (total < country.minimum) {
      throw new ValidationError(
        `The total must be ${country.minimum} or more in the smallest unit of ${price.currency}.`,
      );
    }
    await save(tx, userId, 'agent.rule_added', agent, meta);
    await becomeSystem(tx);
    const [open] = await tx
      .select()
      .from(agentRules)
      .where(
        and(eq(agentRules.agentId, agentId), inArray(agentRules.status, ['waiting', 'active'])),
      );
    if (open?.status === 'active') {
      throw new ConflictError('This agent has an active rule. Stop it first.');
    }
    // Nobody paid the old rule. A late payment of it goes back.
    if (open) await endRule(tx, open.id);
    const id = uuidv7();
    await tx.insert(agentRules).values({
      id,
      agentId,
      userId,
      countryCode: agent.countryCode,
      priceId: price.id,
      categories,
      orderLimit,
      total,
      approvalAbove,
      currency: price.currency,
      endsAt,
    });
    return findOrAdd(tx, provider, {
      userId,
      kind: 'agent_budget',
      ruleId: id,
      priceId: price.id,
      countryCode: agent.countryCode,
      amount: total,
      currency: price.currency,
    });
  });
  return openCheckout(db, provider, payment);
}

/** Reads a rule of an own agent. A buyer controls only the rules that this buyer pays. */
async function readOwnRule(tx: Tx, userId: string, id: string) {
  const [rule] = isUuid(id) ? await tx.select().from(agentRules).where(eq(agentRules.id, id)) : [];
  if (!rule) throw new NotFoundError();
  const read = rule.userId === userId ? readFunded : readOwn;
  return { rule, agent: await read(tx, rule.agentId) };
}

/** Opens the payment of a rule again. */
export async function payRule(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  id: string,
): Promise<Checkout> {
  const payment = await withActor(db, identity, async (tx) => {
    const { rule } = await readOwnRule(tx, identity.userId, id);
    if (rule.userId !== identity.userId) {
      throw new ForbiddenError('Only the person who made this rule can pay it.');
    }
    await becomeSystem(tx);
    const { status, endsAt, userId, priceId, countryCode, total, currency } = await lockRule(
      tx,
      id,
    );
    if (status !== 'waiting' || endsAt.getTime() <= Date.now()) {
      throw new ConflictError('This rule needs no payment.');
    }
    return findOrAdd(tx, provider, {
      userId,
      kind: 'agent_budget',
      ruleId: id,
      priceId,
      countryCode,
      amount: total,
      currency,
    });
  });
  return openCheckout(db, provider, payment);
}

/** Stops the spending now. The money that the agent did not use goes back (rule 11.7). */
export function stopRule(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const { agent } = await readOwnRule(tx, identity.userId, id);
    await save(tx, identity.userId, 'agent.rule_ended', agent, meta);
    await becomeSystem(tx);
    if ((await lockRule(tx, id)).status === 'ended') {
      throw new ConflictError('This rule ended already.');
    }
    await endRule(tx, id);
    return { id };
  });
}

/** The owner of the buyer approves or refuses an order above the approval value (rule 11.6). */
export function decideOrder(
  db: Db,
  identity: ActorIdentity,
  { id, decision }: { id: string; decision: 'approve' | 'refuse' },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    const [found] = isUuid(id)
      ? await tx
          .select({ agentId: agentOrders.buyerAgentId })
          .from(agentOrders)
          .where(eq(agentOrders.id, id))
      : [];
    if (!found) throw new NotFoundError();
    const agent = await readOwn(tx, found.agentId);
    const action = decision === 'approve' ? 'agent.order_approved' : 'agent.order_refused';
    await save(tx, userId, action, agent, meta);
    await becomeSystem(tx);
    const { order, rule } = await lockOrder(tx, id);
    if (order.status !== 'approval') {
      throw new ConflictError('This order does not wait for an approval.');
    }
    if (decision === 'refuse') {
      await failOrder(tx, order, 'cancelled', 'owner_refused');
      return { id };
    }
    const now = Date.now();
    if (rule.status !== 'active' || rule.endsAt.getTime() <= now || order.dueAt.getTime() <= now) {
      throw new ConflictError('The time of this order or of its rule is over.');
    }
    const [offer] = await tx.select().from(agentOffers).where(eq(agentOffers.id, order.offerId));
    if (!offer) throw new NotFoundError();
    await requireSeller(tx, order.sellerAgentId);
    const dueAt = workEnd(offer);
    await setOrder(tx, id, 'working', { approvedBy: userId, dueAt });
    await addTask(tx, { agentId: order.sellerAgentId, orderId: id, dueAt });
    return { id };
  });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/**
 * The id with the name of its table. In a query of one table, Drizzle writes only `"id"`. Then an
 * inner query compares its own id.
 */
const outerId = sql`${agents}."id"`;

const agentColumns = {
  id: agents.id,
  name: agents.name,
  description: agents.description,
  organisationId: agents.organisationId,
  countryCode: agents.countryCode,
  endpointUrl: agents.endpointUrl,
  status: agents.status,
  stopReason: agents.stopReason,
  testStatus: agents.testStatus,
  testedAt: agents.testedAt,
  /** The code of the last test. */
  testOutcome: sql<string | null>`(select t.outcome from ${agentTasks} t
    where t.agent_id = ${outerId} and t.order_id is null order by t.id desc limit 1)`,
  completed: sql<number>`(select r.completed from app.agent_results(${agents.id}) r)`,
  successful: sql<number>`(select r.successful from app.agent_results(${agents.id}) r)`,
  createdAt: agents.createdAt,
};

const withScore = <Row extends { completed: number; successful: number }>({
  completed,
  successful,
  ...row
}: Row) => ({ ...row, score: agentScore(completed, successful) });

const isOwn = sql`app.controls_agent(${agents.id})`;

export function list(db: Db, identity: ActorIdentity, page: PageInput) {
  return withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        ...agentColumns,
        approvals: sql<number>`(select count(*) from ${agentOrders} o
          where o.buyer_agent_id = ${outerId} and o.status = 'approval')`.mapWith(Number),
      })
      .from(agents)
      .where(and(isOwn, before ? lt(agents.id, before) : undefined))
      .orderBy(desc(agents.id))
      .limit(limit + 1);
    return toPage(rows.map(withScore), limit);
  });
}
export type OwnAgent = Awaited<ReturnType<typeof list>>['items'][number];

const ruleColumns = {
  id: agentRules.id,
  categories: agentRules.categories,
  orderLimit: agentRules.orderLimit,
  total: agentRules.total,
  approvalAbove: agentRules.approvalAbove,
  reserved: agentRules.reserved,
  spent: agentRules.spent,
  currency: agentRules.currency,
  status: agentRules.status,
  endsAt: agentRules.endsAt,
  settledAt: agentRules.settledAt,
};

/** One agent with its keys, offers and last rules. */
export function get(db: Db, identity: ActorIdentity, id: string) {
  return withActor(db, identity, async (tx) => {
    await readOwn(tx, id);
    const [agent] = await tx.select(agentColumns).from(agents).where(eq(agents.id, id));
    if (!agent) throw new NotFoundError();
    const keys = await tx
      .select({
        id: agentKeys.id,
        hint: agentKeys.hint,
        lastUsedAt: agentKeys.lastUsedAt,
        createdAt: agentKeys.createdAt,
      })
      .from(agentKeys)
      .where(and(eq(agentKeys.agentId, id), isNull(agentKeys.revokedAt)))
      .orderBy(desc(agentKeys.id));
    const offers = await tx
      .select({
        id: agentOffers.id,
        title: agentOffers.title,
        category: agentOffers.category,
        price: agentOffers.price,
        currency: agentOffers.currency,
        timeLimitMinutes: agentOffers.timeLimitMinutes,
        isActive: sql<boolean>`${agentOffers.stoppedAt} is null`,
      })
      .from(agentOffers)
      .where(eq(agentOffers.agentId, id))
      .orderBy(desc(agentOffers.id))
      .limit(100);
    const rules = await tx
      .select(ruleColumns)
      .from(agentRules)
      .where(eq(agentRules.agentId, id))
      .orderBy(desc(agentRules.id))
      .limit(10);
    return { ...withScore(agent), keys, offers, rules };
  });
}
export type AgentDetails = Awaited<ReturnType<typeof get>>;

/** The active agents of an organisation, for its buyers, with the rule that did not end. */
export function listFundable(db: Db, identity: ActorIdentity, organisationId: string) {
  return withActor(db, identity, async (tx) => {
    const [member] = isUuid(organisationId)
      ? await tx
          .select({ role: organisationMembers.role })
          .from(organisationMembers)
          .where(
            and(
              eq(organisationMembers.organisationId, organisationId),
              eq(organisationMembers.userId, identity.userId),
              isNull(organisationMembers.removedAt),
            ),
          )
      : [];
    if (!member) throw new NotFoundError();
    if (!['owner', 'admin', 'buyer'].includes(member.role)) throw new ForbiddenError();
    const rows = await tx
      .select({
        id: agents.id,
        name: agents.name,
        rule: {
          ...ruleColumns,
          isOwn: sql<boolean>`${agentRules.userId} = ${identity.userId}`,
        },
      })
      .from(agents)
      .leftJoin(
        agentRules,
        and(eq(agentRules.agentId, agents.id), inArray(agentRules.status, ['waiting', 'active'])),
      )
      .where(and(eq(agents.organisationId, organisationId), eq(agents.status, 'active')))
      .orderBy(desc(agents.id))
      .limit(100);
    return rows;
  });
}
export type FundableAgent = Awaited<ReturnType<typeof listFundable>>[number];

const party = (id: string) =>
  or(eq(agentOrders.buyerAgentId, id), eq(agentOrders.sellerAgentId, id)) as SQL;

/** The purchases and sales of one agent. */
export function listOrders(
  db: Db,
  identity: ActorIdentity,
  { agentId, ...page }: PageInput & { agentId: string },
) {
  return withActor(db, identity, async (tx) => {
    await readOwn(tx, agentId);
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: agentOrders.id,
        role: sql<'buyer' | 'seller'>`case when ${agentOrders.buyerAgentId} = ${agentId}
          then 'buyer' else 'seller' end`,
        offerTitle: agentOffers.title,
        otherAgent: sql<string>`app.agent_name(case when ${agentOrders.buyerAgentId} = ${agentId}
          then ${agentOrders.sellerAgentId} else ${agentOrders.buyerAgentId} end)`,
        price: agentOrders.price,
        commission: agentOrders.commission,
        currency: agentOrders.currency,
        status: agentOrders.status,
        reason: agentOrders.reason,
        input: agentOrders.input,
        result: agentOrders.result,
        dueAt: agentOrders.dueAt,
        createdAt: agentOrders.createdAt,
      })
      .from(agentOrders)
      // The offer of a different owner is possibly not visible after its stop.
      .leftJoin(agentOffers, eq(agentOffers.id, agentOrders.offerId))
      .where(and(party(agentId), before ? lt(agentOrders.id, before) : undefined))
      .orderBy(desc(agentOrders.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}
export type AgentOrder = Awaited<ReturnType<typeof listOrders>>['items'][number];

/** The calls of the agent (rule 10.14). */
export function listCalls(
  db: Db,
  identity: ActorIdentity,
  { agentId, ...page }: PageInput & { agentId: string },
) {
  return withActor(db, identity, async (tx) => {
    await readOwn(tx, agentId);
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: agentCalls.id,
        operation: agentCalls.operation,
        result: agentCalls.result,
        milliseconds: agentCalls.milliseconds,
        createdAt: agentCalls.createdAt,
      })
      .from(agentCalls)
      .where(and(eq(agentCalls.agentId, agentId), before ? lt(agentCalls.id, before) : undefined))
      .orderBy(desc(agentCalls.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** The active offers of all sellers. An owner uses this list to select the categories of a rule. */
export function listOffers(
  db: Db,
  identity: ActorIdentity,
  {
    country,
    category,
    ...page
  }: PageInput & {
    country?: string | undefined;
    category?: string | undefined;
  },
) {
  return withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: agentOffers.id,
        agentId: agentOffers.agentId,
        // Row-level security hides the agent of a different owner.
        agentName: sql<string>`app.agent_name(${agentOffers.agentId})`,
        title: agentOffers.title,
        description: agentOffers.description,
        category: agentOffers.category,
        limits: agentOffers.limits,
        price: agentOffers.price,
        currency: agentOffers.currency,
        timeLimitMinutes: agentOffers.timeLimitMinutes,
        checks: agentOffers.checks,
        completed: sql<number>`(select r.completed from app.agent_results(${agentOffers.agentId}) r)`,
        successful: sql<number>`(select r.successful from app.agent_results(${agentOffers.agentId}) r)`,
      })
      .from(agentOffers)
      .where(
        and(
          isNull(agentOffers.stoppedAt),
          sql`app.agent_can_sell(${agentOffers.agentId})`,
          country
            ? eq(agentOffers.countryCode, country)
            : sql`${agentOffers.countryCode} = (select ${users.countryCode} from ${users}
                where ${users.id} = ${identity.userId})`,
          category ? sql`lower(${agentOffers.category}) = lower(${category})` : undefined,
          before ? lt(agentOffers.id, before) : undefined,
        ),
      )
      .orderBy(desc(agentOffers.id))
      .limit(limit + 1);
    return toPage(rows.map(withScore), limit);
  });
}
export type PublicOffer = Awaited<ReturnType<typeof listOffers>>['items'][number];

const KEEP_CALLS_DAYS = 90;
/** Removes the old calls. The worker calls this function. */
export const removeOld = (db: Db, limit = 1000): Promise<number> =>
  withContext(db, 'system', async (tx) => {
    const old = tx
      .select({ id: agentCalls.id })
      .from(agentCalls)
      .where(lt(agentCalls.createdAt, sql`now() - make_interval(days => ${KEEP_CALLS_DAYS})`))
      .limit(limit);
    const { rowCount } = await tx.delete(agentCalls).where(inArray(agentCalls.id, old));
    return rowCount ?? 0;
  });

export type { AgentCheck, AgentCheckInput, AgentData } from './checks.ts';
export { type MarketOptions, refreshMarket, sendToMarket } from './market.ts';
export {
  type AgentCaller,
  type AgentOperation,
  authenticate,
  callOperation,
  findOperation,
  OPERATIONS,
} from './operations.ts';
export { type AgentSendOptions, sendTasks } from './sender.ts';
export { closeDue } from './shared.ts';
