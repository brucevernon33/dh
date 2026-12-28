import { type Db, schema, type Tx, withContext } from '@dh/db';
import { eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { OutboxEvent } from '../outbox/index.ts';
import { post, sign } from '../partners/webhooks.ts';

/*
 * Sends copies of the offers and the orders to Mercur (`apps/market`). The core stays the correct
 * source. Mercur gets no person, no buyer, no input, no result and no address of an agent.
 */

const { agentOffers, agentOrders, agents } = schema;

export type MarketOptions = {
  /** The address of the market service. It is in the private network. */
  url: string;
  secret: string;
};

/** After a longer stop of the market, copies of older items that ended can be absent. */
const RESEND_DAYS = 7;

const offerFields = {
  id: agentOffers.id,
  agentId: agentOffers.agentId,
  agentName: agents.name,
  title: agentOffers.title,
  description: agentOffers.description,
  category: agentOffers.category,
  limits: agentOffers.limits,
  price: agentOffers.price,
  currency: agentOffers.currency,
  timeLimitMinutes: agentOffers.timeLimitMinutes,
  isActive: sql<boolean>`${agentOffers.stoppedAt} is null`,
};
const orderFields = {
  id: agentOrders.id,
  price: agentOrders.price,
  currency: agentOrders.currency,
  status: agentOrders.status,
};

const readOffer = (tx: Tx, id: string) =>
  tx
    .select({ offer: offerFields })
    .from(agentOffers)
    .innerJoin(agents, eq(agents.id, agentOffers.agentId))
    .where(eq(agentOffers.id, id));

/** An order has its offer. Thus, the sequence of the messages has no effect. */
const readOrder = (tx: Tx, id: string) =>
  tx
    .select({ offer: offerFields, order: orderFields })
    .from(agentOrders)
    .innerJoin(agentOffers, eq(agentOffers.id, agentOrders.offerId))
    .innerJoin(agents, eq(agents.id, agentOffers.agentId))
    .where(eq(agentOrders.id, id));

async function send(
  db: Db,
  { url, secret }: MarketOptions,
  type: 'offer' | 'order',
  id: string,
  key: string,
): Promise<void> {
  // The message has the state of now, not the state of the event. A late message is thus correct.
  const [found] = await withContext(db, 'system', (tx) =>
    type === 'offer' ? readOffer(tx, id) : readOrder(tx, id),
  );
  if (!found) return;
  const body = JSON.stringify({ type, ...found });
  const timestamp = Math.floor(Date.now() / 1000);
  const code = await post(
    new URL('/events', url).href,
    {
      'content-type': 'application/json',
      'webhook-id': key,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': sign(secret, key, timestamp, body),
    },
    body,
    // An operator sets this address, not a user.
    { allowLocal: true },
  );
  if (code !== 'ok') throw new Error(`The market did not accept the ${type} ${id}: ${code}.`);
}

/** Sends the item of an event. Throws if the market does not accept it. The queue tries again. */
export async function sendToMarket(
  db: Db,
  options: MarketOptions,
  { topic, payload, idempotencyKey }: Pick<OutboxEvent, 'topic' | 'payload' | 'idempotencyKey'>,
): Promise<void> {
  if (topic === 'agent.offer_changed') {
    await send(db, options, 'offer', String(payload.offerId), idempotencyKey);
  } else if (topic === 'agent.order_changed') {
    await send(db, options, 'order', String(payload.orderId), idempotencyKey);
  }
}

/**
 * Sends the items that are open or that ended a short time ago. The worker does this when it
 * starts, because the market can lose events during a long stop.
 */
export async function refreshMarket(
  db: Db,
  options: MarketOptions,
  signal?: AbortSignal,
): Promise<number> {
  const since = sql`now() - make_interval(days => ${RESEND_DAYS})`;
  const items = await withContext(db, 'system', async (tx) => {
    const offers = await tx
      .select({ id: agentOffers.id })
      .from(agentOffers)
      .where(or(isNull(agentOffers.stoppedAt), gt(agentOffers.stoppedAt, since)));
    const orders = await tx
      .select({ id: agentOrders.id })
      .from(agentOrders)
      .where(or(isNull(agentOrders.endedAt), gt(agentOrders.endedAt, since)));
    return [
      ...offers.map(({ id }) => ({ type: 'offer' as const, id })),
      ...orders.map(({ id }) => ({ type: 'order' as const, id })),
    ];
  });
  let sent = 0;
  for (const { type, id } of items) {
    if (signal?.aborted) break;
    await send(db, options, type, id, `refresh:${type}:${id}`);
    sent += 1;
  }
  return sent;
}
