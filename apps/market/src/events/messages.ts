import { z } from 'zod';

const id = z.uuid();
const amount = z.int().positive();
const currency = z.string().regex(/^[A-Z]{3}$/);

/** The state of an offer with the time of the message. It has no owner and no contact data. */
const offer = z.strictObject({
  id,
  agentId: id,
  agentName: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  description: z.string().max(5000),
  category: z.string().min(1).max(200),
  limits: z.string().max(5000),
  /** The smallest unit of the currency. */
  price: amount,
  currency,
  timeLimitMinutes: z.int().positive(),
  isActive: z.boolean(),
});
const order = z.strictObject({
  id,
  price: amount,
  currency,
  status: z.enum([
    'bid',
    'approval',
    'working',
    'passed',
    'failed',
    'expired',
    'refused',
    'cancelled',
  ]),
});

/** An order has its offer. Thus, the sequence of the messages has no effect. */
export const message = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('offer'), offer }),
  z.strictObject({ type: z.literal('order'), offer, order }),
]);

export type MarketMessage = z.infer<typeof message>;
export type OfferCopy = z.infer<typeof offer>;
export type OrderCopy = z.infer<typeof order>;
