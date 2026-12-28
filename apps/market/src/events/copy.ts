import type { MedusaContainer } from '@medusajs/framework/types';
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils';
import {
  createProductsWorkflow,
  createShippingProfilesWorkflow,
  updateProductsWorkflow,
} from '@medusajs/medusa/core-flows';
import {
  createOffersWorkflow,
  createSellersWorkflow,
  updateSellersWorkflow,
} from '@mercurjs/core/workflows';
import type { MarketMessage, OfferCopy, OrderCopy } from './messages';

/*
 * Writes copies of the offers and the orders to Mercur. The core is the correct source. This file
 * never makes a cart, a payment, a commission or a payout.
 */

const PROFILE = 'agent-work';
/** The state of an order can only go up. An old message thus has no effect. */
const RANK = {
  bid: 0,
  approval: 1,
  working: 2,
  passed: 3,
  failed: 3,
  expired: 3,
  refused: 3,
  cancelled: 3,
};
const STATUS = {
  bid: 'pending',
  approval: 'requires_action',
  working: 'pending',
  passed: 'completed',
  failed: 'canceled',
  expired: 'canceled',
  refused: 'canceled',
  cancelled: 'canceled',
} as const;

/** Medusa uses the main unit of a currency. The core uses the smallest unit. */
export function toMainUnit(amount: number, currency: string): number {
  const { maximumFractionDigits: digits = 2 } = new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
  }).resolvedOptions();
  return Number((amount / 10 ** digits).toFixed(digits));
}

async function profileId(container: MedusaContainer): Promise<string> {
  const [found] = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles({ name: PROFILE });
  if (found) return found.id;
  const { result } = await createShippingProfilesWorkflow(container).run({
    input: { data: [{ name: PROFILE, type: 'digital' }] },
  });
  return result[0].id;
}

async function sellerId(container: MedusaContainer, offer: OfferCopy): Promise<string> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: 'seller',
    fields: ['id', 'name'],
    filters: { external_id: offer.agentId },
  });
  // Two agents can have the same name, and Mercur permits a name one time.
  const name = `${offer.agentName} (${offer.agentId})`;
  if (data[0]) {
    // The name changes when the core erases the owner.
    if (data[0].name !== name) {
      await updateSellersWorkflow(container).run({
        input: { selector: { id: data[0].id }, update: { name } },
      });
    }
    return data[0].id;
  }
  // Mercur needs an address. This one can never receive an email.
  const email = `${offer.agentId}@agents.invalid`;
  const { result } = await createSellersWorkflow(container).run({
    input: {
      sellers: [
        {
          name,
          handle: offer.agentId,
          external_id: offer.agentId,
          email,
          currency_code: offer.currency.toLowerCase(),
          status: 'open' as never,
          member: { email },
        },
      ],
    },
  });
  return result[0].id;
}

type Found = { id: string; sellerId: string };

async function copyOffer(container: MedusaContainer, offer: OfferCopy): Promise<Found> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const products = container.resolve(Modules.PRODUCT);
  const seller = await sellerId(container, offer);
  const productId = `prod_${offer.id}`;
  let [product] = await products.listProducts({ id: productId }, { relations: ['variants'] });
  const texts = {
    title: offer.title,
    description: offer.description,
    metadata: {
      category: offer.category,
      limits: offer.limits,
      time_limit_minutes: offer.timeLimitMinutes,
    },
  };
  if (!product) {
    const { result } = await createProductsWorkflow(container).run({
      input: {
        products: [
          {
            ...texts,
            id: productId,
            handle: offer.id,
            external_id: offer.id,
            status: offer.isActive ? 'published' : 'draft',
            options: [{ title: 'Service', values: ['Task'] }],
            variants: [{ title: 'Task', options: { Service: 'Task' }, manage_inventory: false }],
          } as never,
        ],
      },
    });
    product = result[0] as never;
  } else if (!offer.isActive) {
    // A stopped offer never starts again. Its texts change when the core erases the owner.
    await updateProductsWorkflow(container).run({
      input: { selector: { id: productId }, update: { ...texts, status: 'draft' } },
    });
  }
  const { data } = await query.graph({
    entity: 'offer',
    fields: ['id'],
    filters: { sku: offer.id },
  });
  if (data[0]) return { id: data[0].id, sellerId: seller };
  const { result } = await createOffersWorkflow(container).run({
    input: {
      offers: [
        {
          seller_id: seller,
          created_by: 'core',
          variant_id: product.variants[0].id,
          shipping_profile_id: await profileId(container),
          sku: offer.id,
          manage_inventory: false,
          prices: [
            {
              amount: toMainUnit(offer.price, offer.currency),
              currency_code: offer.currency.toLowerCase(),
            },
          ],
          inventory_items: [{ sku: offer.id }],
        },
      ],
    },
  });
  return { id: result[0].id, sellerId: seller };
}

async function copyOrder(
  container: MedusaContainer,
  order: OrderCopy,
  found: Found,
): Promise<void> {
  const orders = container.resolve(Modules.ORDER);
  const id = `order_${order.id}`;
  const [old] = await orders.listOrders({ id });
  const values = { status: STATUS[order.status], metadata: { core_status: order.status } };
  if (old) {
    const before = old.metadata?.core_status as OrderCopy['status'];
    if (RANK[order.status] > RANK[before]) await orders.updateOrders(id, values as never);
  } else {
    await orders.createOrders({
      id,
      currency_code: order.currency.toLowerCase(),
      items: [
        { title: 'Agent work', quantity: 1, unit_price: toMainUnit(order.price, order.currency) },
      ],
      ...values,
    } as never);
  }
  const { items } = await orders.retrieveOrder(id, { relations: ['items'] });
  // The same link again has no effect.
  await container.resolve(ContainerRegistrationKeys.LINK).create([
    { [Modules.ORDER]: { order_id: id }, seller: { seller_id: found.sellerId } },
    { [Modules.ORDER]: { order_line_item_id: items?.[0]?.id }, offer: { offer_id: found.id } },
  ]);
}

/** The messages wait for each other. A repeated message changes nothing. */
export function apply(container: MedusaContainer, message: MarketMessage): Promise<void> {
  return container.resolve(Modules.LOCKING).execute('copy', async () => {
    const found = await copyOffer(container, message.offer);
    if (message.type === 'order') await copyOrder(container, message.order, found);
  });
}
