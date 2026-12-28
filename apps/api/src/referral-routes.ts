import { admin, type Mailer, needs, referrals } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

/** Needs, referrals, links, consent and disputes. See docs/architecture/step-2-referral-core.md. */
export function addReferralRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  messages: { mailer: Mailer; appName: string },
): void {
  const need = { 200: one(schemas.need), ...errors };
  const referral = { 200: one(schemas.referral), ...errors };

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs',
      ...signedIn,
      request: { query: schemas.needsQuery },
      responses: { 200: many(schemas.need), ...errors },
    }),
    async (c) => c.json(wirePage(await needs.list(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/needs',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.need), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await needs.listMine(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/needs',
      ...signedIn,
      request: { body: body(schemas.needInput) },
      responses: { 201: one(schemas.need), ...errors },
    }),
    async (c) => {
      const { endsAt, ...input } = c.req.valid('json');
      const values = { ...input, endsAt: new Date(endsAt) };
      const data = await needs.create(db, c.get('actor'), values, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: need,
    }),
    async (c) => {
      const data = await needs.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/needs/{id}',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.needInput) },
      responses: need,
    }),
    async (c) => {
      const { endsAt, ...input } = c.req.valid('json');
      const values = { ...input, endsAt: new Date(endsAt) };
      const { id } = c.req.valid('param');
      const data = await needs.update(db, c.get('actor'), id, values, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/needs/{id}/submit',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.submitNeed) },
      responses: need,
    }),
    async (c) => {
      const input = { needId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await needs.submit(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/needs/{id}/return',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.reasonBody) },
      responses: need,
    }),
    async (c) => {
      const input = { needId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await needs.returnToDraft(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  for (const [action, change] of [
    ['approve', needs.approve],
    ['close', needs.close],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/needs/{id}/${action}`,
        ...signedIn,
        request: { params: schemas.idParam },
        responses: need,
      }),
      async (c) => {
        const data = await change(db, c.get('actor'), c.req.valid('param').id, requestMeta(c));
        return c.json({ data: wire(data) }, 200);
      },
    );
  }

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/needs/{id}/link',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.referralLink), ...errors },
    }),
    async (c) => {
      const data = await referrals.getLink(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs/{id}/referrals',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.referral), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const page = await referrals.listForNeed(db, c.get('actor'), id, c.req.valid('query'));
      return c.json(wirePage(page), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/needs/{id}/referrals',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newReferral) },
      responses: { 201: one(schemas.referral), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      const data = await referrals.send(db, c.get('actor'), id, input, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/referrals',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.referral), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await referrals.listMine(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/referrals/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: referral,
    }),
    async (c) => {
      const data = await referrals.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/referrals/{id}/accept',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.acceptReferral) },
      responses: referral,
    }),
    async (c) => {
      const input = { referralId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await referrals.accept(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  for (const [action, change] of [
    ['start', referrals.start],
    ['succeed', referrals.succeed],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/referrals/{id}/${action}`,
        ...signedIn,
        request: { params: schemas.idParam },
        responses: referral,
      }),
      async (c) => {
        const input = { referralId: c.req.valid('param').id };
        const data = await change(db, c.get('actor'), input, requestMeta(c));
        return c.json({ data: wire(data) }, 200);
      },
    );
  }
  for (const [action, change] of [
    ['reject', referrals.reject],
    ['dispute', referrals.openDispute],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/referrals/{id}/${action}`,
        ...signedIn,
        request: { params: schemas.idParam, body: body(schemas.reasonBody) },
        responses: referral,
      }),
      async (c) => {
        const input = { referralId: c.req.valid('param').id, ...c.req.valid('json') };
        const data = await change(db, c.get('actor'), input, requestMeta(c));
        return c.json({ data: wire(data) }, 200);
      },
    );
  }
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/referrals/{id}/remove-consent',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: referral,
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await referrals.removeOwnConsent(db, c.get('actor'), id, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/links/{code}',
      ...signedIn,
      request: { params: schemas.linkParam },
      responses: { 200: one(schemas.openedLink), ...errors },
    }),
    async (c) => {
      const data = await referrals.openLink(db, c.get('actor'), c.req.valid('param').code);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/links/{code}/respond',
      ...signedIn,
      request: { params: schemas.linkParam, body: body(schemas.linkResponse) },
      responses: { 201: one(schemas.referral), ...errors },
    }),
    async (c) => {
      const { code } = c.req.valid('param');
      const input = c.req.valid('json');
      const data = await referrals.respondToLink(db, c.get('actor'), code, input, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );

  // The consent page. A person without an account uses it, so there is no session.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/consent/{token}',
      request: { params: schemas.tokenParam },
      responses: { 200: one(schemas.consentView), ...errors },
    }),
    async (c) => {
      const data = await referrals.viewConsent(db, c.req.valid('param').token);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/consent/{token}/code',
      request: { params: schemas.tokenParam },
      responses: { 200: one(schemas.maskedEmail), ...errors },
    }),
    async (c) => {
      const data = await referrals.requestConsentCode(db, c.req.valid('param').token, messages);
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/consent/{token}',
      request: { params: schemas.tokenParam, body: body(schemas.consentInput) },
      responses: { 200: one(schemas.consentView), ...errors },
    }),
    async (c) => {
      const { token } = c.req.valid('param');
      const data = await referrals.decideConsent(db, token, c.req.valid('json'), requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/disputes',
      ...signedIn,
      request: { query: schemas.disputesQuery },
      responses: { 200: many(schemas.adminDispute), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listDisputes(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/disputes/{id}/resolve',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.disputeDecision) },
      responses: { 200: one(schemas.adminDispute), ...errors },
    }),
    async (c) => {
      const input = { disputeId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await admin.resolveDispute(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
}
