import { admin, assistant, type Identity, images, reviews, safeError, search } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { createMiddleware } from 'hono/factory';
import { type AppEnv, type Log, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

type Options = {
  identity: Identity;
  searchIndex: search.SearchIndex | null;
  connector: assistant.Connector;
  log: Log;
};

/** Search, places, saved searches, reviews, profiles and the assistant (step 4). */
export function addDiscoveryRoutes(app: OpenAPIHono<AppEnv>, db: Db, options: Options): void {
  const { connector, identity, log } = options;
  const logError = (message: string) => (error: unknown) =>
    log.error({ error: safeError(error) }, message);
  const searchOptions: search.SearchOptions = {
    db,
    index: options.searchIndex,
    onIndexError: logError('The search index did not answer. The database did the search.'),
  };
  const assistantOptions: assistant.AssistantOptions = {
    db,
    connector,
    onError: logError('The assistant did not answer.'),
  };
  /** Limits one person (rule 16.3). It operates after the check of the session. */
  const limit = (name: string, max: number) =>
    createMiddleware<AppEnv>(async (c, next) => {
      await identity.limit(name, c.get('actor').userId, { max, windowSeconds: 60 });
      await next();
    });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/places',
      request: { query: schemas.placesQuery },
      responses: { 200: many(schemas.place), ...errors },
    }),
    async (c) => c.json({ data: await search.places(db, c.req.valid('query').country) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs',
      ...signedIn,
      middleware: limit('search', 60),
      request: { query: schemas.needsQuery },
      responses: { 200: many(schemas.need), ...errors },
    }),
    async (c) =>
      c.json(
        wirePage(await search.needs(searchOptions, c.get('actor'), c.req.valid('query'))),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/needs/{id}/similar',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: many(schemas.need), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await assistant.findDuplicates(db, c.get('actor'), id);
      return c.json({ data: wire(data) }, 200);
    },
  );

  const saved = { 200: one(schemas.savedSearch), ...errors };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/searches',
      ...signedIn,
      responses: { 200: many(schemas.savedSearch), ...errors },
    }),
    async (c) => c.json({ data: wire(await search.saved.list(db, c.get('actor'))) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/searches',
      ...signedIn,
      request: { body: body(schemas.newSavedSearch) },
      responses: { 201: one(schemas.savedSearch), ...errors },
    }),
    async (c) => {
      const data = await search.saved.create(db, c.get('actor'), c.req.valid('json'));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/me/searches/{id}',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.savedSearchChange) },
      responses: saved,
    }),
    async (c) => {
      const change = { id: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await search.saved.setAlerts(db, c.get('actor'), change);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/me/searches/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.idOnly), ...errors },
    }),
    async (c) => {
      const data = await search.saved.remove(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data }, 200);
    },
  );

  const review = { 200: one(schemas.review), ...errors };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/referrals/{id}/reviews',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(schemas.referralReviews), ...errors },
    }),
    async (c) => {
      const data = await reviews.forReferral(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/referrals/{id}/reviews',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newReview) },
      responses: { 201: one(schemas.review), ...errors },
    }),
    async (c) => {
      const input = { referralId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await reviews.create(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/reviews/{id}/reply',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.replyBody) },
      responses: review,
    }),
    async (c) => {
      const input = { reviewId: c.req.valid('param').id, ...c.req.valid('json') };
      return c.json({ data: wire(await reviews.reply(db, c.get('actor'), input)) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/reviews/{id}/appeal',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.reasonBody) },
      responses: review,
    }),
    async (c) => {
      const input = { reviewId: c.req.valid('param').id, ...c.req.valid('json') };
      const data = await reviews.appeal(db, c.get('actor'), input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/profiles/{kind}/{id}',
      ...signedIn,
      request: { params: schemas.profileParam },
      responses: { 200: one(schemas.profile), ...errors },
    }),
    async (c) => {
      const [actor, subject] = [c.get('actor'), c.req.valid('param')];
      const profile = await reviews.getProfile(db, actor, subject);
      const imageId = await images.findId(db, actor, subject);
      return c.json({ data: { ...profile, imageId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/profiles/{kind}/{id}/reviews',
      ...signedIn,
      request: { params: schemas.profileParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.review), ...errors },
    }),
    async (c) => {
      const subject = c.req.valid('param');
      const page = await reviews.list(db, c.get('actor'), subject, c.req.valid('query'));
      return c.json(wirePage(page), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/assistant',
      ...signedIn,
      responses: { 200: one(schemas.assistantStatus), ...errors },
    }),
    async (c) =>
      c.json({ data: { available: await assistant.isAvailable(assistantOptions) } }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/assistant/draft',
      ...signedIn,
      middleware: limit('assistant', 10),
      request: { body: body(schemas.assistantText) },
      responses: { 200: one(schemas.draftProposal), ...errors },
    }),
    async (c) =>
      c.json({ data: await assistant.draftNeed(assistantOptions, c.req.valid('json').text) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/assistant/question',
      ...signedIn,
      middleware: limit('assistant', 10),
      request: { body: body(schemas.assistantText) },
      responses: { 200: one(schemas.searchFilters), ...errors },
    }),
    async (c) =>
      c.json(
        { data: await assistant.readQuestion(assistantOptions, c.req.valid('json').text) },
        200,
      ),
  );
  const settings = { 200: one(schemas.assistantSettings), ...errors };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/admin/assistant',
      ...signedIn,
      responses: settings,
    }),
    async (c) =>
      c.json({ data: wire(await admin.getAssistant(db, c.get('actor'), connector)) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/admin/assistant',
      ...signedIn,
      request: { body: body(schemas.assistantInput) },
      responses: settings,
    }),
    async (c) => {
      const input = c.req.valid('json');
      const data = await admin.updateAssistant(
        db,
        c.get('actor'),
        connector,
        input,
        requestMeta(c),
      );
      return c.json({ data: wire(data) }, 200);
    },
  );
}
