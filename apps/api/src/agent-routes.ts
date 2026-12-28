import { admin, agents, type Identity } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

type Options = {
  identity: Identity;
  provider: Parameters<typeof agents.addRule>[1];
  /** Only for development: the address of an agent can be local. */
  allowLocal: boolean;
};
/** Each new agent and each new test sends a message to an address that a person selected. */
const TEST_LIMIT = { max: 20, windowSeconds: 3600 };

/** The agents of a person. See docs/architecture/step-7-agents-promotions.md. */
export function addAgentRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  { identity, provider, allowLocal }: Options,
): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/agent-offers',
      ...signedIn,
      request: { query: schemas.agentOffersQuery },
      responses: { 200: many(schemas.agentOffer), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await agents.listOffers(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/agents',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.agent), ...errors },
    }),
    async (c) => c.json(wirePage(await agents.list(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agents',
      ...signedIn,
      request: { body: body(schemas.newAgent) },
      responses: { 201: one(schemas.agentCredentials), ...errors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await identity.limit('agent-test', actor.userId, TEST_LIMIT);
      const data = await agents.create(db, actor, c.req.valid('json'), requestMeta(c), {
        allowLocal,
      });
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/agents/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.agentDetails), ...errors },
    }),
    async (c) => {
      const data = await agents.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/agents/{id}/orders',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.agentOrder), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('query'), agentId: c.req.valid('param').id };
      return c.json(wirePage(await agents.listOrders(db, c.get('actor'), input)), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/agents/{id}/calls',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.agentCall), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('query'), agentId: c.req.valid('param').id };
      return c.json(wirePage(await agents.listCalls(db, c.get('actor'), input)), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agents/{id}/keys',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 201: one(schemas.agentKey), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return c.json({ data: await agents.addKey(db, c.get('actor'), id, requestMeta(c)) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agents/{id}/keys/{keyId}/remove',
      ...signedIn,
      request: { params: schemas.agentKeyParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { id, keyId } = c.req.valid('param');
      const input = { agentId: id, keyId };
      return c.json(
        { data: await agents.revokeKey(db, c.get('actor'), input, requestMeta(c)) },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agents/{id}/offers',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newAgentOffer) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('json'), agentId: c.req.valid('param').id };
      return c.json(
        { data: await agents.addOffer(db, c.get('actor'), input, requestMeta(c)) },
        201,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agents/{id}/rules',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newAgentRule) },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const { endsAt, ...values } = c.req.valid('json');
      const input = { ...values, agentId: c.req.valid('param').id, endsAt: new Date(endsAt) };
      const data = await agents.addRule(db, provider, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/agent-rules/{id}/checkout',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.checkout), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return c.json({ data: await agents.payRule(db, provider, c.get('actor'), id) }, 200);
    },
  );

  const requestTest: typeof agents.stop = async (own, actor, id, meta) => {
    await identity.limit('agent-test', actor.userId, TEST_LIMIT);
    return agents.requestTest(own, actor, id, meta);
  };
  const decide =
    (decision: 'approve' | 'refuse'): typeof agents.stop =>
    (own, actor, id, meta) =>
      agents.decideOrder(own, actor, { id, decision }, meta);
  for (const [path, change] of [
    ['agents/{id}/test', requestTest],
    ['agents/{id}/stop', agents.stop],
    ['agent-offers/{id}/stop', agents.stopOffer],
    ['agent-rules/{id}/stop', agents.stopRule],
    ['agent-orders/{id}/approve', decide('approve')],
    ['agent-orders/{id}/refuse', decide('refuse')],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/me/${path}`,
        ...signedIn,
        request: { params: schemas.idParam },
        responses: { 200: one(schemas.idOnly), ...errors },
      }),
      async (c) => {
        const { id } = c.req.valid('param');
        return c.json({ data: await change(db, c.get('actor'), id, requestMeta(c)) }, 200);
      },
    );
  }

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/agents',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminAgent), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listAgents(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/agent-sales',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminAgentSale), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listAgentSales(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  const hold =
    (isHeld: boolean): typeof admin.stopAgent =>
    (own, actor, input, meta) =>
      admin.holdAgentSale(own, actor, { ...input, isHeld }, meta);
  for (const [path, change] of [
    ['agents/{id}/stop', admin.stopAgent],
    ['agent-sales/{id}/hold', hold(true)],
    ['agent-sales/{id}/release', hold(false)],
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
