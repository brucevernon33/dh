import { type Identity, images } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from './http.ts';
import { body, errors, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

const LIMIT = { max: 30, windowSeconds: 3600 };
const file = {
  required: true,
  description: 'The content of a PNG, JPEG or WebP file of less than 2 MB.',
  content: {
    'image/png': { schema: z.any() },
    'image/jpeg': { schema: z.any() },
    'image/webp': { schema: z.any() },
  },
};

/** Profile photos and logos (section 26). */
export function addImageRoutes(
  app: OpenAPIHono<AppEnv>,
  db: Db,
  identity: Identity,
  options: images.FetchOptions,
): void {
  const changed = { 200: one(schemas.imageChange), ...errors };
  /** An image needs much processor time, and an address causes a call to a different server. */
  const limit = createMiddleware<AppEnv>(async (c, next) => {
    await identity.limit('images', c.get('actor').userId, LIMIT);
    await next();
  });
  const read = async (request: Request) => Buffer.from(await request.arrayBuffer());

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/images/{id}',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: {
        200: { description: 'The image', content: { 'image/webp': { schema: z.any() } } },
        ...errors,
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const content = await images.read(db, c.get('actor'), id);
      // The browser asks each time. Thus, a removed image goes away immediately (rule 20.10).
      const headers = { 'cache-control': 'private, no-cache', etag: `"${id}"` };
      if (c.req.header('if-none-match') === headers.etag) return c.body(null, 304, headers);
      return c.body(new Uint8Array(content), 200, { ...headers, 'content-type': 'image/webp' });
    },
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/me/photo',
      ...signedIn,
      middleware: limit,
      request: { body: file },
      responses: changed,
    }),
    async (c) =>
      c.json({ data: await images.setPhoto(db, c.get('actor'), await read(c.req.raw)) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/me/photo',
      ...signedIn,
      responses: changed,
    }),
    async (c) => c.json({ data: await images.setPhoto(db, c.get('actor'), null) }, 200),
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/organisations/{id}/logo',
      ...signedIn,
      middleware: limit,
      request: { params: schemas.idParam, body: file },
      responses: changed,
    }),
    async (c) => {
      const source = { kind: 'upload', content: await read(c.req.raw) } as const;
      const { id } = c.req.valid('param');
      const data = await images.setLogo(db, c.get('actor'), id, source, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/organisations/{id}/logo',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: changed,
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await images.setLogo(db, c.get('actor'), id, { kind: 'none' }, requestMeta(c));
      return c.json({ data }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/organisations/{id}/logo/find',
      ...signedIn,
      middleware: limit,
      request: { params: schemas.idParam, body: body(schemas.websiteInput) },
      responses: { 200: one(schemas.foundLogo), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { website } = c.req.valid('json');
      return c.json({ data: await images.findLogo(db, c.get('actor'), id, website, options) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/organisations/{id}/logo/copy',
      ...signedIn,
      middleware: limit,
      request: { params: schemas.idParam, body: body(schemas.logoCopy) },
      responses: changed,
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const source = c.req.valid('json');
      const actor = c.get('actor');
      const data = await images.setLogo(db, actor, id, source, requestMeta(c), options);
      return c.json({ data }, 200);
    },
  );
}
