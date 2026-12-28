import type { AuthenticatedSession, DomainError } from '@dh/core';
import type { ActorIdentity } from '@dh/db';
import type { HttpBindings } from '@hono/node-server';
import type { Context } from 'hono';
import type { ApiErrorCode } from './client/index.ts';

export type AppEnv = {
  Bindings: Partial<HttpBindings>;
  Variables: { requestId: string; session: AuthenticatedSession; actor: ActorIdentity };
};

export type Log = {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
};

export const AUTH_PATH = '/api/auth/';

const STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  STRONG_FACTOR_REQUIRED: 403,
  UNTRUSTED_ORIGIN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  LAST_SUPERADMIN: 409,
  PLAN_REQUIRED: 402,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_ERROR: 500,
  OVERLOADED: 503,
} as const satisfies Record<Exclude<ApiErrorCode, 'NETWORK_ERROR'> | DomainError['code'], number>;

/** The login endpoints have the error shape of Better Auth. */
export function fail(c: Context<AppEnv>, code: keyof typeof STATUS, message: string): Response {
  const body = c.req.path.startsWith(AUTH_PATH)
    ? { code, message }
    : { error: { code, message, requestId: c.get('requestId') } };
  return c.json(body, STATUS[code]);
}

/** The type of a value after JSON: each `Date` is a string. */
type Wire<T> = T extends Date
  ? string
  : T extends readonly (infer Item)[]
    ? Wire<Item>[]
    : T extends object
      ? { [Key in keyof T]: Wire<T[Key]> }
      : T;

export const wire = <T>(value: T): Wire<T> => JSON.parse(JSON.stringify(value)) as Wire<T>;

export function wirePage<T>({ items, nextCursor }: { items: T[]; nextCursor?: string }) {
  return { data: wire(items), ...(nextCursor !== undefined && { nextCursor }) };
}
