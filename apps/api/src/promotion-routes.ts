import { admin, type Identity, promotions } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

type Options = {
  identity: Identity;
  provider: Parameters<typeof promotions.buy>[1];
};
/** One person cannot find the bids of others with many small changes (rule 16.3). */
const BID_LIMIT = { max: 60, windowSeconds: 60 };

/** The sponsored positions. See docs/architecture/step-7-agents-promotions.md. */
export function addPromotionRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  { identity, provider }: Options,
): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/promotions/current',
      ...signedIn,
      request: { query: schemas.currentPromotionsQuery },
      responses: { 200: one(z.array(schemas.sponsoredNeed)), ...errors },
    }),
    async (c) => {
      const data = await promotions.listCurrent(db, c.get('actor'), c.req.valid('query'));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/promotions/cities',
      ...signedIn,
      request: { query: schemas.countryQuery },
      responses: { 200: one(z.array(schemas.promotionCity)), ...errors },
    }),
    async (c) => {
      const { country } = c.req.valid('query');
      return c.json({ data: await promotions.listCities(db, c.get('actor'), country) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/promotions/periods',
      ...signedIn,
      request: { query: schemas.periodsQuery },
      responses: { 200: one(schemas.promotionPeriods), ...errors },
    }),
    async (c) => {
      const { country, placeId, from } = c.req.valid('query');
      const data = await promotions.listPeriods(db, c.get('actor'), {
        countryCode: country,
        placeId,
        from: from ? new Date(from) : undefined,
      });
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/promotions',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: {
        200: one(schemas.ownPromotions),
        ...errors,
      },
    }),
    async (c) => {
      const { bids, positions } = await promotions.listMine(
        db,
        c.get('actor'),
        c.req.valid('query'),
      );
      const { data, nextCursor } = wirePage(positions);
      return c.json(
        { data: { bids: wire(bids), positions: data, nextCursor: nextCursor ?? null } },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/promotions/bids',
      ...signedIn,
      request: { body: body(schemas.newBid) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await identity.limit('promotion-bid', actor.userId, BID_LIMIT);
      const { startsAt, ...input } = c.req.valid('json');
      const values = { ...input, startsAt: new Date(startsAt) };
      return c.json({ data: await promotions.bid(db, actor, values, requestMeta(c)) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/promotions/bids/{id}/cancel',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return c.json(
        { data: await promotions.cancelBid(db, c.get('actor'), id, requestMeta(c)) },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/promotions/purchases',
      ...signedIn,
      request: { body: body(schemas.newPurchase) },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await identity.limit('promotion-bid', actor.userId, BID_LIMIT);
      const { startsAt, ...input } = c.req.valid('json');
      const values = { ...input, startsAt: new Date(startsAt) };
      const data = await promotions.buy(db, provider, actor, values, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/promotions/{id}/checkout',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return c.json({ data: await promotions.pay(db, provider, c.get('actor'), id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/promotions',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminPromotion), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listPromotions(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/promotion-cities',
      ...signedIn,
      responses: { 200: one(z.array(schemas.adminPromotionCity)), ...errors },
    }),
    async (c) => c.json({ data: await admin.listPromotionCities(db, c.get('actor')) }, 200),
  );
  const setCity =
    (isOpen: boolean): typeof admin.removePromotion =>
    (own, actor, input, meta) =>
      admin.setPromotionCity(own, actor, { ...input, isOpen }, meta);
  for (const [path, change] of [
    ['promotions/{id}/remove', admin.removePromotion],
    ['promotion-cities/{id}/open', setCity(true)],
    ['promotion-cities/{id}/close', setCity(false)],
  ] as const) {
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
