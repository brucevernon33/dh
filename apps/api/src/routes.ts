import { account, admin, FRESH_SECONDS, type Identity, images, organisations } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { sql } from 'drizzle-orm';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, json, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

export function addRoutes(app: OpenAPIHono<AppEnv>, db: Db, identity: Identity): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/health/live',
      responses: { 200: json(schemas.health) },
    }),
    (c) => c.json({ status: 'ok' as const }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/health/ready',
      responses: { 200: json(schemas.health), 503: json(schemas.health, 'Not ready') },
    }),
    async (c) => {
      try {
        await db.execute(sql`select 1`);
        return c.json({ status: 'ok' as const }, 200);
      } catch {
        return c.json({ status: 'unavailable' as const }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/countries',
      responses: { 200: one(z.array(schemas.country)), ...errors },
    }),
    async (c) => {
      const countries = await admin.listActiveCountries(db);
      const data = countries.map(({ code, name, currency, defaultLocale, timeZone }) => ({
        code,
        name,
        currency,
        defaultLocale,
        timeZone,
      }));
      return c.json({ data }, 200);
    },
  );

  // The signed-in user.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me',
      ...signedIn,
      responses: { 200: one(schemas.me), ...errors },
    }),
    async (c) => {
      const { sessionId: id, createdAt, expiresAt, authStrength } = c.get('session');
      const actor = c.get('actor');
      const [profile, imageId] = await Promise.all([
        account.getProfile(db, actor),
        images.findId(db, actor, { kind: 'person', id: actor.userId }),
      ]);
      const freshUntil = new Date(createdAt.getTime() + FRESH_SECONDS * 1000);
      const session = { id, createdAt, expiresAt, freshUntil };
      return c.json({ data: wire({ ...profile, imageId, authStrength, session }) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/me/time-zone',
      ...signedIn,
      request: { body: body(schemas.timeZoneChoice) },
      responses: { 200: one(schemas.timeZoneChoice), ...errors },
    }),
    async (c) => {
      const input = c.req.valid('json');
      await account.setTimeZone(db, c.get('actor'), input.timeZone);
      return c.json({ data: input }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/sessions',
      ...signedIn,
      responses: { 200: one(z.array(schemas.session)), ...errors },
    }),
    async (c) => {
      const { sessionId, userId } = c.get('session');
      const sessions = await identity.listSessions(userId);
      const data = sessions.map((item) => ({ ...item, current: item.id === sessionId }));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/me/sessions/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      await identity.revokeSession(c.get('session').userId, id);
      return c.json({ data: { id } }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.organisation), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await organisations.list(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/organisations',
      ...signedIn,
      request: { body: body(schemas.newOrganisation) },
      responses: { 201: one(schemas.organisation), ...errors },
    }),
    async (c) => {
      const input = c.req.valid('json');
      const data = await organisations.create(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.organisation), ...errors },
    }),
    async (c) => {
      const data = await organisations.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );

  // Administration. The core examines the strong factor, the permission and the scope.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/overview',
      ...signedIn,
      responses: { 200: one(schemas.overview), ...errors },
    }),
    async (c) => c.json({ data: await admin.overview(db, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/users',
      ...signedIn,
      request: { query: schemas.usersQuery },
      responses: { 200: many(schemas.adminUser), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listUsers(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/users/{id}/warn',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newWarning) },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { userId: c.req.valid('param').id, ...c.req.valid('json') };
      return c.json({ data: await admin.warnUser(db, c.get('actor'), input, requestMeta(c)) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/users/{id}/credits',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.creditChange) },
      responses: { 200: one(schemas.creditTotal), ...errors },
    }),
    async (c) => {
      const input = { userId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await admin.changeCredits(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  for (const [action, change] of [
    ['suspend', admin.suspendUser],
    ['restore', admin.restoreUser],
  ] as const) {
    app.openapi(
      createRoute({
        method: 'post',
        path: `/api/v1/admin/users/{id}/${action}`,
        ...signedIn,
        request: { params: schemas.idParam, body: body(schemas.reasonBody) },
        responses: { 200: one(schemas.adminUser), ...errors },
      }),
      async (c) => {
        const input = { userId: c.req.valid('param').id, reason: c.req.valid('json').reason };
        const data = await change(db, c.get('actor'), input, requestMeta(c));
        return c.json({ data: wire(data) }, 200);
      },
    );
  }
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/roles',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.adminRole), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listRoles(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/admin/roles',
      ...signedIn,
      request: { body: body(schemas.newRole) },
      responses: { 201: one(schemas.adminRole), ...errors },
    }),
    async (c) => {
      const data = await admin.grantRole(db, c.get('actor'), c.req.valid('json'), requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/admin/roles/{id}',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.reasonBody) },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { roleId: c.req.valid('param').id, reason: c.req.valid('json').reason };
      const data = await admin.revokeRole(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/audit',
      ...signedIn,
      request: { query: schemas.auditQuery },
      responses: { 200: many(schemas.auditEvent), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await admin.listAudit(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/countries',
      ...signedIn,
      responses: { 200: one(z.array(schemas.adminCountry)), ...errors },
    }),
    async (c) => c.json({ data: wire(await admin.listCountries(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/admin/countries/{code}',
      ...signedIn,
      request: { params: schemas.codeParam, body: body(schemas.countryChange) },
      responses: { 200: one(schemas.adminCountry), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await admin.updateCountry(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
}
