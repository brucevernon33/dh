import { type Mailer, opportunities } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

/** Opportunities before a need (rules 2.3 and 5.4 to 5.6). See docs/architecture/step-11-opportunities.md. */
export function addOpportunityRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  messages: { mailer: Mailer; appName: string },
): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/opportunities',
      ...signedIn,
      request: { query: schemas.opportunitiesQuery },
      responses: { 200: many(schemas.opportunity), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await opportunities.list(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/opportunities',
      ...signedIn,
      request: { query: schemas.pageQuery },
      responses: { 200: many(schemas.opportunity), ...errors },
    }),
    async (c) =>
      c.json(wirePage(await opportunities.listMine(db, c.get('actor'), c.req.valid('query'))), 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs/{id}/opportunities',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: many(schemas.opportunity), ...errors },
    }),
    async (c) => {
      const data = await opportunities.listRelated(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/open-needs',
      ...signedIn,
      responses: { 200: one(z.array(schemas.openNeed)), ...errors },
    }),
    async (c) => c.json({ data: await opportunities.listOpenNeeds(db, c.get('actor')) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunities',
      ...signedIn,
      request: { body: body(schemas.newOpportunity) },
      responses: { 201: one(schemas.opportunity), ...errors },
    }),
    async (c) => {
      const { endsAt, ...input } = c.req.valid('json');
      const data = await opportunities.create(db, c.get('actor'), {
        ...input,
        endsAt: new Date(endsAt),
      });
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/opportunities/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.opportunityDetails), ...errors },
    }),
    async (c) => {
      const data = await opportunities.get(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunities/{id}/stop',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const data = await opportunities.stop(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunities/{id}/requests',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.opportunityRequest) },
      responses: { 201: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      return c.json({ data: await opportunities.request(db, c.get('actor'), input) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunities/{id}/requests/{requestId}/answer',
      ...signedIn,
      request: { params: schemas.requestParams, body: body(schemas.opportunityAnswer) },
      responses: { 200: one(schemas.answeredRequest), ...errors },
    }),
    async (c) => {
      const input = { ...c.req.valid('param'), ...c.req.valid('json') };
      const data = await opportunities.answer(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data }, 200);
    },
  );

  // The consent page. A person without an account uses it, so there is no session.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/opportunity-consent/{token}',
      request: { params: schemas.tokenParam },
      responses: { 200: one(schemas.opportunityConsentView), ...errors },
    }),
    async (c) => {
      const data = await opportunities.viewOpportunityConsent(db, c.req.valid('param').token);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunity-consent/{token}/code',
      request: { params: schemas.tokenParam },
      responses: { 200: one(schemas.maskedEmail), ...errors },
    }),
    async (c) => {
      const { token } = c.req.valid('param');
      return c.json({ data: await opportunities.requestOpportunityCode(db, token, messages) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/opportunity-consent/{token}',
      request: { params: schemas.tokenParam, body: body(schemas.consentInput) },
      responses: { 200: one(schemas.opportunityConsentView), ...errors },
    }),
    async (c) => {
      const { token } = c.req.valid('param');
      const data = await opportunities.decideOpportunityConsent(db, token, c.req.valid('json'));
      return c.json({ data: wire(data) }, 200);
    },
  );
}
