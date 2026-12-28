import { admin, type Identity, moderation, privacy } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { createMiddleware } from 'hono/factory';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

const HOUR = 3600;

/** Reports, removals, appeals, privacy requests and sign-up checks (step 5). */
export function addSafetyRoutes(app: OpenAPIHono<AppEnv>, db: Db, identity: Identity): void {
  /** Limits one person (rule 16.3). It operates after the check of the session. */
  const limit = (name: string, max: number) =>
    createMiddleware<AppEnv>(async (c, next) => {
      await identity.limit(name, c.get('actor').userId, { max, windowSeconds: HOUR });
      await next();
    });
  const done = { 200: one(schemas.idOnly), ...errors };

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/reports',
      ...signedIn,
      middleware: limit('report', 20),
      request: { body: body(schemas.newReport) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) =>
      c.json({ data: await moderation.report(db, c.get('actor'), c.req.valid('json')) }, 201),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/warnings',
      ...signedIn,
      responses: { 200: one(z.array(schemas.ownWarning)), ...errors },
    }),
    async (c) => c.json({ data: wire(await moderation.listOwnWarnings(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/removals',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.ownRemoval), ...errors },
    }),
    async (c) =>
      c.json(
        wirePage(await moderation.listOwnRemovals(db, c.get('actor'), c.req.valid('query'))),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/removals/{id}/appeal',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.reasonBody) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { removalId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await moderation.appeal(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/data-export',
      ...signedIn,
      middleware: limit('data-export', 5),
      responses: { 200: one(z.record(z.string(), z.unknown())), ...errors },
    }),
    async (c) => {
      const data = {
        ...(await privacy.exportData(db, c.get('actor'), requestMeta(c))),
        connections: await identity.listConnections(c.get('actor').userId),
      };
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/privacy-requests',
      ...signedIn,
      responses: { 200: many(schemas.privacyRequest), ...errors },
    }),
    async (c) => c.json({ data: wire(await privacy.list(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/privacy-requests',
      ...signedIn,
      request: { body: body(schemas.newPrivacyRequest) },
      responses: { 201: one(schemas.privacyRequest), ...errors },
    }),
    async (c) => {
      const data = await privacy.request(db, c.get('actor'), c.req.valid('json'), requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/reports',
      ...signedIn,
      request: { query: schemas.openQuery },
      responses: { 200: many(schemas.adminReport), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listReports(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/removals',
      ...signedIn,
      request: { query: schemas.removalsQuery },
      responses: { 200: many(schemas.adminRemoval), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listRemovals(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/removals',
      ...signedIn,
      request: { body: body(schemas.newRemoval) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const data = await admin.removeItem(db, c.get('actor'), c.req.valid('json'), requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  for (const [path, change] of [
    ['reports/{id}/dismiss', admin.dismissReport],
    ['removals/{id}/restore', admin.restoreItem],
  ] as [string, typeof admin.restoreItem][]) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/admin/${path}`,
        ...signedIn,
        request: { params: schemas.idParam, body: body(schemas.reasonBody) },
        responses: done,
      }),
      async (c) => {
        const input = { id: c.req.valid('param').id, ...c.req.valid('json') };
        return c.json({ data: await change(db, c.get('actor'), input, requestMeta(c)) }, 200);
      },
    );
  }
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/removals/{id}/erasure',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.erasureBody) },
      responses: done,
    }),
    async (c) => {
      const input = { id: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await admin.requestErasure(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/removals/{id}/erasure/approve',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: done,
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await admin.approveErasure(db, c.get('actor'), id, requestMeta(c));
      return c.json({ data }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/appeals',
      ...signedIn,
      request: { query: schemas.openQuery },
      responses: { 200: many(schemas.adminAppeal), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listAppeals(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/review-appeals',
      ...signedIn,
      request: { query: schemas.openQuery },
      responses: { 200: many(schemas.adminReviewAppeal), ...errors },
    }),
    async (c) =>
      c.json(
        wirePage(await admin.listReviewAppeals(db, c.get('actor'), c.req.valid('query'))),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/privacy-requests',
      ...signedIn,
      request: { query: schemas.openQuery },
      responses: { 200: many(schemas.adminPrivacyRequest), ...errors },
    }),
    async (c) =>
      c.json(
        wirePage(await admin.listPrivacyRequests(db, c.get('actor'), c.req.valid('query'))),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/country-checks',
      ...signedIn,
      request: { query: schemas.openQuery },
      responses: { 200: many(schemas.adminCountryCheck), ...errors },
    }),
    async (c) =>
      c.json(
        wirePage(await admin.listCountryChecks(db, c.get('actor'), c.req.valid('query'))),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/sign-ups',
      ...signedIn,
      request: { query: schemas.signUpsQuery },
      responses: { 200: many(schemas.adminSignUp), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listSignUps(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/organisations',
      ...signedIn,
      request: { query: schemas.organisationsQuery },
      responses: { 200: many(schemas.adminOrganisation), ...errors },
    }),
    async (c) => {
      const page = await admin.listOrganisations(db, c.get('actor'), c.req.valid('query'));
      return c.json(wirePage(page), 200);
    },
  );
  for (const [path, decide] of [
    ['appeals', admin.resolveAppeal],
    ['review-appeals', admin.resolveReviewAppeal],
    ['privacy-requests', admin.resolvePrivacyRequest],
    ['sign-ups', admin.resolveSignUp],
    ['country-checks', admin.resolveCountryCheck],
    ['organisations', admin.resolveOrganisation],
  ] as [string, typeof admin.resolveAppeal][]) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/admin/${path}/{id}/resolve`,
        ...signedIn,
        request: { params: schemas.idParam, body: body(schemas.decisionBody) },
        responses: done,
      }),
      async (c) => {
        const input = { id: c.req.valid('param').id, ...c.req.valid('json') };
        return c.json({ data: await decide(db, c.get('actor'), input, requestMeta(c)) }, 200);
      },
    );
  }

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/network-exceptions',
      ...signedIn,
      responses: { 200: many(schemas.networkException), ...errors },
    }),
    async (c) => c.json({ data: wire(await admin.listNetworkExceptions(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/network-exceptions',
      ...signedIn,
      request: { body: body(schemas.newNetworkException) },
      responses: { 201: one(schemas.networkId), ...errors },
    }),
    async (c) => {
      const input = c.req.valid('json');
      const data = await admin.addNetworkException(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/admin/network-exceptions/{id}',
      ...signedIn,
      request: { params: schemas.networkId },
      responses: { 200: one(schemas.networkId), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await admin.removeNetworkException(db, c.get('actor'), id, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
}
