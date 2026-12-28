import { admin, type Identity, money, partners } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

const HOUR = 3600;

type Options = { identity: Identity; allowLocal: boolean };

/** The pages for partners, administrators and connected applications. They need a session. */
export function addPartnerRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  { identity, allowLocal }: Options,
): void {
  const done = { 200: one(schemas.idOnly), ...errors };

  // The connected applications of a person (rule 10.11).
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/connections',
      ...signedIn,
      responses: { 200: many(schemas.connection), ...errors },
    }),
    async (c) => c.json({ data: wire(await identity.listConnections(c.get('actor').userId)) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/me/connections/{clientId}',
      ...signedIn,
      request: { params: schemas.oauthClientParam },
      responses: { 200: one(schemas.removedConnection), ...errors },
    }),
    async (c) => {
      const { clientId } = c.req.valid('param');
      await identity.removeConnection(c.get('actor').userId, clientId);
      return c.json({ data: { clientId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/oauth-clients/{clientId}',
      ...signedIn,
      request: { params: schemas.oauthClientParam },
      responses: { 200: one(schemas.oauthClient), ...errors },
    }),
    async (c) => {
      const { clientId } = c.req.valid('param');
      return c.json({ data: await identity.describeClient(c.get('actor').userId, clientId) }, 200);
    },
  );

  // The page of a partner.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/partners',
      ...signedIn,
      responses: { 200: many(schemas.partner), ...errors },
    }),
    async (c) => c.json({ data: wire(await partners.listOwn(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners',
      ...signedIn,
      request: { body: body(schemas.newPartner) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const data = await partners.request(db, c.get('actor'), c.req.valid('json'), requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/partners/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.partnerDetails), ...errors },
    }),
    async (c) => {
      const data = await partners.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/clients',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newPartnerApplication) },
      responses: { 201: one(schemas.partnerCredentials), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      const data = await partners.addClient(db, c.get('actor'), id, input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/clients/{clientId}/stop',
      ...signedIn,
      request: { params: schemas.applicationParam },
      responses: done,
    }),
    async (c) => {
      const { id: partnerId, clientId } = c.req.valid('param');
      const input = { partnerId, clientId };
      return c.json(
        { data: await partners.stopClient(db, c.get('actor'), input, requestMeta(c)) },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/webhooks',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newWebhook) },
      responses: { 201: one(schemas.webhookSecret), ...errors },
    }),
    async (c) => {
      const input = { partnerId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await partners.addWebhook(db, c.get('actor'), input, requestMeta(c), {
        allowLocal,
      });
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/webhooks/{webhookId}/stop',
      ...signedIn,
      request: { params: schemas.webhookParam },
      responses: done,
    }),
    async (c) => {
      const { id: partnerId, webhookId } = c.req.valid('param');
      const input = { partnerId, webhookId };
      return c.json(
        { data: await partners.stopWebhook(db, c.get('actor'), input, requestMeta(c)) },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/partners/{id}/deliveries',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.webhookDelivery), ...errors },
    }),
    async (c) => {
      const input = { partnerId: c.req.valid('param').id, ...c.req.valid('query') };
      return c.json(wirePage(await partners.listDeliveries(db, c.get('actor'), input)), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/partners/{id}/calls',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.partnerCall), ...errors },
    }),
    async (c) => {
      const input = { partnerId: c.req.valid('param').id, ...c.req.valid('query') };
      return c.json(wirePage(await partners.listCalls(db, c.get('actor'), input)), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/test-users',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 201: one(schemas.testUser), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const actor = c.get('actor');
      await identity.limit('test-user', actor.userId, { max: 20, windowSeconds: HOUR });
      const partner = await partners.requireTestPartner(db, actor, id, requestMeta(c));
      return c.json({ data: await identity.addTestUser(partner) }, 201);
    },
  );

  // The payments that a partner collects (rule 24.4).
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/partners/{id}/reports',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(z.array(schemas.partnerReport)), ...errors },
    }),
    async (c) => {
      const data = await money.listPartnerReports(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/partners/{id}/reports',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newPartnerReport) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { partnerId: c.req.valid('param').id, ...c.req.valid('json') };
      return c.json({ data: await money.sendPartnerReport(db, c.get('actor'), input) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/partners/{id}/payments',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newPartnerPayment) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { paidOn, ...payment } = c.req.valid('json');
      const partnerId = c.req.valid('param').id;
      const input = { ...payment, partnerId, paidAt: new Date(paidOn) };
      const data = await money.recordPartnerPayment(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/partners/{id}/comparison',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.monthQuery },
      responses: { 200: one(schemas.partnerComparison), ...errors },
    }),
    async (c) => {
      const { month = new Date().toISOString().slice(0, 7) } = c.req.valid('query');
      const input = { partnerId: c.req.valid('param').id, month };
      const data = await money.comparePartnerReport(db, c.get('actor'), input);
      return c.json({ data: wire(data) }, 200);
    },
  );

  // The income of referrals between two countries (rule 25.9).
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/country-shares',
      ...signedIn,
      responses: { 200: one(z.array(schemas.countryShare)), ...errors },
    }),
    async (c) => c.json({ data: await admin.listCountryShares(db, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/country-shares',
      ...signedIn,
      request: { body: body(schemas.newCountryShare) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = c.req.valid('json');
      const data = await admin.setCountryShare(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );

  // The administrator (rule 10.7).
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/partners',
      ...signedIn,
      request: { query: schemas.partnersQuery },
      responses: { 200: many(schemas.adminPartner), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await partners.listForAdmin(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/partners/{id}/decide',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.decidePartner) },
      responses: done,
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await partners.decidePartner(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/partner-clients/{id}/decide',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.decideApplication) },
      responses: done,
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await partners.decideClient(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/partners/{id}/shares',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newShare) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { partnerId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await partners.proposeShare(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  for (const [action, work] of [
    ['approve', partners.approveShare],
    ['cancel', partners.cancelShare],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/admin/partner-shares/{id}/${action}`,
        ...signedIn,
        request: { params: schemas.idParam },
        responses: done,
      }),
      async (c) => {
        const { id } = c.req.valid('param');
        return c.json({ data: await work(db, c.get('actor'), id, requestMeta(c)) }, 200);
      },
    );
  }
}
