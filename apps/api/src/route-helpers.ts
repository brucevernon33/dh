import { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { AppEnv } from './http.ts';
import * as schemas from './schemas.ts';

export const json = <Schema extends z.ZodType>(schema: Schema, description = 'Success') => ({
  description,
  content: { 'application/json': { schema } },
});
export const one = <Schema extends z.ZodType>(schema: Schema) => json(z.object({ data: schema }));
export const many = <Schema extends z.ZodType>(schema: Schema) =>
  json(z.object({ data: z.array(schema), nextCursor: z.string().optional() }));
export const body = <Schema extends z.ZodType>(schema: Schema) => ({
  required: true,
  content: { 'application/json': { schema } },
});
export const signedIn = {
  security: [{ session: [] }],
};
export const errors = { default: json(schemas.failure, 'An error') };

export const requestMeta = (c: Context<AppEnv>) => ({ requestId: c.get('requestId') });
