import { admin, money, NotFoundError, trades } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

/** Prices, plans, payments, rewards and payouts. See docs/architecture/step-3-money.md. */
export function addMoneyRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  provider: money.PaymentProvider | money.PaymentProviders,
): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/prices',
      responses: { 200: one(z.array(schemas.price)), ...errors },
    }),
    async (c) => {
      const prices = await money.listPrices(db);
      return c.json({ data: prices.map(toPrice) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/plan',
      ...signedIn,
      responses: { 200: one(schemas.plan), ...errors },
    }),
    async (c) => {
      const plan = await money.getPlan(db, c.get('actor'), provider);
      return c.json({ data: wire({ ...plan, price: plan.price && toPrice(plan.price) }) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/plan/checkout',
      ...signedIn,
      // A call without a body is a payment without automatic renewal.
      request: { body: { ...body(schemas.planCheckout), required: false } },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const { renews } = c.req.valid('json');
      return c.json({ data: await money.startPlan(db, provider, c.get('actor'), { renews }) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/plan/stop-renewal',
      ...signedIn,
      responses: { 200: one(z.object({ id: z.uuid() })), ...errors },
    }),
    async (c) => c.json({ data: await money.stopRenewal(db, c.get('actor'), requestMeta(c)) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/payout-accounts',
      ...signedIn,
      responses: { 200: one(z.array(schemas.payoutAccount)), ...errors },
    }),
    async (c) =>
      c.json({ data: await money.listPayoutAccounts(db, provider, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/payout-accounts/{provider}/open',
      ...signedIn,
      request: { params: z.object({ provider: z.string().max(40) }) },
      responses: { 200: one(z.object({ url: z.string() })), ...errors },
    }),
    async (c) => {
      const { provider: name } = c.req.valid('param');
      const actor = c.get('actor');
      const data = await money.openPayoutAccount(db, provider, actor, name, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/referrals/{id}/accept',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.acceptReferral) },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const input = { referralId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await money.startAcceptance(db, provider, c.get('actor'), input);
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/payments',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.payment), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await money.listPayments(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/credits',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.creditEntry), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await money.listCredits(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/payments/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.invoice), ...errors },
    }),
    async (c) => {
      const data = await money.getInvoice(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/rewards',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.reward), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await money.listRewards(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/earnings',
      ...signedIn,
      responses: { 200: one(z.array(schemas.earnings)), ...errors },
    }),
    async (c) => c.json({ data: await money.getEarnings(db, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/payouts',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.payout), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await money.listPayouts(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/payouts',
      ...signedIn,
      request: { body: body(schemas.payoutRequest) },
      responses: { 201: one(z.array(schemas.payout)), ...errors },
    }),
    async (c) => {
      const { currency } = c.req.valid('json');
      const actor = c.get('actor');
      const data = await money.requestPayout(db, provider, actor, currency, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );

  // The provider calls this endpoint. An error makes the provider send the message again.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/webhooks/payments/{provider}',
      request: { params: schemas.providerParam },
      responses: { 200: one(z.object({ received: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const { provider: name } = c.req.valid('param');
      const sender = money.asProviders(provider).all.find((item) => item.name === name);
      if (!sender) throw new NotFoundError();
      await money.receiveEvent(db, sender, await c.req.text(), c.req.raw.headers);
      return c.json({ data: { received: true as const } }, 200);
    },
  );

  // The payment page of the test provider. It needs no session, as the page of a real provider.
  const requireTestProvider = () => {
    const found = money.asProviders(provider).all.find(({ name }) => name === 'test');
    if (!found) throw new NotFoundError();
    return found;
  };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/test-checkout/{id}',
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.testCheckout), ...errors },
    }),
    async (c) => {
      requireTestProvider();
      return c.json({ data: await money.readTestCheckout(db, c.req.valid('param').id) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/test-checkout/{id}',
      request: { params: schemas.idParam, body: body(schemas.testOutcome) },
      responses: { 200: one(schemas.testCheckout), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const testProvider = requireTestProvider();
      await money.completeTestCheckout(db, testProvider, id, c.req.valid('json').outcome);
      return c.json({ data: await money.readTestCheckout(db, id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/trades',
      ...signedIn,
      request: { query: schemas.pricesQuery },
      responses: { 200: many(schemas.trade), ...errors },
    }),
    async (c) => {
      const page = await trades.list(db, c.get('actor'), c.req.valid('query'));
      // The id of a trade stays in the cursor only.
      const items = page.items.map(({ id: _id, ...item }) => item);
      return c.json(wirePage({ ...page, items }), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/prices/overview',
      ...signedIn,
      responses: { 200: one(z.array(schemas.countryPriceOverview)), ...errors },
    }),
    async (c) => c.json({ data: await admin.priceOverview(db, provider, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/admin/countries/{code}/price-levels',
      ...signedIn,
      request: { params: schemas.codeParam, body: body(schemas.priceLevels) },
      responses: { 200: one(schemas.codeParam), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await admin.setPriceLevels(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/admin/countries/{code}/settings',
      ...signedIn,
      request: { params: schemas.codeParam, body: body(schemas.countrySettings) },
      responses: { 200: one(schemas.codeParam), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await admin.setCountrySettings(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/prices',
      ...signedIn,
      request: { query: schemas.pricesQuery },
      responses: { 200: many(schemas.adminPrice), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listPrices(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/prices',
      ...signedIn,
      request: { body: body(schemas.newPrice) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { startsAt, ...input } = c.req.valid('json');
      const values = { ...input, startsAt: startsAt ? new Date(startsAt) : undefined };
      const data = await admin.proposePrice(db, c.get('actor'), values, requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/prices/{id}/approve',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await admin.approvePrice(db, c.get('actor'), id, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/payments',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminPayment), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listPayments(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/payouts',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminPayout), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listPayouts(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/rewards/held',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.heldReward), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listHeldRewards(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  type Change = typeof admin.cancelPrice;
  const holdReward =
    (isHeld: boolean): Change =>
    (own, actor, input, meta) =>
      admin.holdReward(own, actor, { ...input, isHeld }, meta);
  const hold =
    (isHeld: boolean): Change =>
    (own, actor, input, meta) =>
      admin.holdPayout(own, actor, { ...input, isHeld }, meta);
  for (const [path, change] of [
    ['prices/{id}/cancel', admin.cancelPrice],
    ['payments/{id}/refund', admin.refundPayment],
    ['payouts/{id}/hold', hold(true)],
    ['payouts/{id}/release', hold(false)],
    ['rewards/{id}/hold', holdReward(true)],
    ['rewards/{id}/release', holdReward(false)],
  ] as [string, Change][]) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/admin/${path}`,
        ...signedIn,
        request: { params: schemas.idParam, body: body(schemas.reasonBody) },
        responses: { 200: one(schemas.idOnly), ...errors },
      }),
      async (c) => {
        const input = { id: c.req.valid('param').id, ...c.req.valid('json') };
        return c.json({ data: await change(db, c.get('actor'), input, requestMeta(c)) }, 200);
      },
    );
  }
}

const toPrice = ({
  id: _id,
  freeAction: _freeAction,
  promotionPrice: _promotionPrice,
  ...price
}: money.Price) => price;
