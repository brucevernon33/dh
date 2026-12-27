import {
  DomainError,
  type Identity,
  OAUTH_SERVER_PATHS,
  type PartnerAccess,
  type PartnerChannel,
  partners,
  RESOURCE_PATHS,
  safeError,
  type search,
} from '@dh/core';
import type { Db } from '@dh/db';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { Context } from 'hono';
import { z } from 'zod';
import { type AppEnv, type Log, wire } from './http.ts';
import { requestMeta } from './route-helpers.ts';

/*
 * The REST API and the MCP server for partners. Both use the operations of `packages/core`.
 * docs/architecture/step-6-partners.md explains the rules.
 */

export type PartnerOptions = {
  db: Db;
  identity: Identity;
  searchIndex: search.SearchIndex | null;
  appName: string;
  /** The address of the web application. It is also the address of the OAuth server. */
  baseUrl: string;
  log: Log;
};
type Caller = Extract<PartnerAccess, { caller: unknown }>['caller'];

/** These paths need no origin, because the caller is a server. They use no cookie. */
export const isPartnerPath = (path: string): boolean =>
  path === RESOURCE_PATHS.mcp ||
  path.startsWith(`${RESOURCE_PATHS.api}/`) ||
  OAUTH_SERVER_PATHS.includes(path);

const USER_LIMIT = { max: 120, windowSeconds: 60 };
const PARTNER_LIMIT = { max: 1200, windowSeconds: 60 };

/** A query has only text. Changes each value to the type that the operation needs. */
function readQuery(operation: partners.Operation, query: Record<string, string | undefined>) {
  const values: Record<string, unknown> = { ...query };
  for (const [name, text] of Object.entries(query)) {
    if (text === undefined) continue;
    const field = operation.input.shape[name];
    const type = field && z.toJSONSchema(field, { io: 'input' }).type;
    if (type === 'integer' || type === 'number') values[name] = text === '' ? text : Number(text);
    if (type === 'boolean') values[name] = text === 'true' ? true : text === 'false' ? false : text;
  }
  return values;
}

/** The answer for an application that needs one more right (RFC 6750). */
export function missingScopeHeader(
  { scope }: partners.MissingScopeError,
  path: string,
  baseUrl: string,
): string {
  const resource = path === RESOURCE_PATHS.mcp ? RESOURCE_PATHS.mcp : RESOURCE_PATHS.api;
  const metadata = new URL(`/.well-known/oauth-protected-resource${resource}`, baseUrl).href;
  return `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${metadata}"`;
}

export function addPartnerAccess(app: OpenAPIHono<AppEnv>, options: PartnerOptions): void {
  const { db, identity, searchIndex, appName, baseUrl, log } = options;
  const context = { db, search: { index: searchIndex }, baseUrl };

  async function authorize(
    c: Context<AppEnv>,
    channel: PartnerChannel,
  ): Promise<Caller | Response> {
    const access = await identity.authorizePartner(c.req.raw, channel);
    if ('refusal' in access) return access.refusal;
    const { userId, clientId, partnerId } = access.caller;
    await identity.limit('partner-user', `${userId}:${clientId}`, USER_LIMIT);
    await identity.limit('partner', partnerId, PARTNER_LIMIT);
    return access.caller;
  }

  app.get('/.well-known/*', (c) => identity.discover(c.req.raw));

  // The REST API.
  for (const operation of partners.OPERATIONS) {
    const { method, path } = operation.http;
    const pattern = `${RESOURCE_PATHS.api}${path.replace(/\{(\w+)\}/g, ':$1')}`;
    app.on(method.toUpperCase(), pattern, async (c) => {
      const caller = await authorize(c, 'api');
      if (caller instanceof Response) return caller;
      const input =
        method === 'get'
          ? readQuery(operation, c.req.query())
          : ((await c.req.json().catch(() => null)) as unknown);
      const isObject = typeof input === 'object' && input !== null && !Array.isArray(input);
      const data = await partners.callOperation(context, operation, {
        caller,
        channel: 'api',
        // The path has priority over the body.
        input: isObject ? { ...input, ...c.req.param() } : input,
        key: c.req.header('idempotency-key'),
        meta: requestMeta(c),
      });
      return c.json({ data: wire(data) }, operation.hasKey ? 201 : 200);
    });
  }
  app.get('/api/partner/openapi.json', (c) => c.json(describeApi(appName, baseUrl)));

  // The MCP server. Each request makes its own server, without a session.
  const mcp = createMcpHandler(
    ({ authInfo }) => {
      const extra = authInfo?.extra as { caller: Caller; requestId: string } | undefined;
      if (!extra) throw new Error('The MCP server got a request without a caller.');
      return createServer(extra.caller, { requestId: extra.requestId });
    },
    {
      legacy: 'reject',
      // The tools do not change while the server operates.
      maxSubscriptions: 0,
      onerror: (error) => log.info({ error: safeError(error) }, 'An MCP request was refused.'),
    },
  );

  function createServer(caller: Caller, meta: { requestId: string }): McpServer {
    const server = new McpServer(
      { name: appName, version: '1.0.0' },
      {
        instructions:
          'Use these tools to post needs, refer persons and follow the results. Ask the person before you publish a need, refer somebody or confirm a result. Payments and consent occur only on the web pages of the platform.',
      },
    );
    for (const operation of partners.OPERATIONS) {
      const { name, title, description, input, isRead, hasKey } = operation;
      const inputSchema = hasKey
        ? input.extend({
            idempotencyKey: z
              .string()
              .max(200)
              .optional()
              .describe('Use the same key again to repeat a request without a second record.'),
          })
        : input;
      server.registerTool(
        name,
        {
          title,
          description,
          inputSchema,
          annotations: {
            readOnlyHint: isRead,
            destructiveHint: !isRead,
            idempotentHint: isRead,
            openWorldHint: false,
          },
        },
        async (values: Record<string, unknown>) => {
          const { idempotencyKey, ...rest } = values;
          try {
            const result = await partners.callOperation(context, operation, {
              caller,
              channel: 'mcp',
              input: hasKey ? rest : values,
              key: idempotencyKey as string | undefined,
              meta,
            });
            return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
          } catch (error) {
            return toToolError(error, meta.requestId);
          }
        },
      );
    }
    return server;
  }

  /** The model can correct a known error. A different error shows no details. */
  function toToolError(error: unknown, requestId: string) {
    const isKnown = error instanceof DomainError;
    if (!isKnown) log.error({ requestId, error: safeError(error) }, 'A tool failed.');
    const text = isKnown ? error.message : `An unexpected error occurred. Request: ${requestId}`;
    return { content: [{ type: 'text' as const, text }], isError: true };
  }

  app.all(RESOURCE_PATHS.mcp, async (c) => {
    const caller = await authorize(c, 'mcp');
    if (caller instanceof Response) return caller;
    const meta = requestMeta(c);
    const parsedBody =
      c.req.method === 'POST'
        ? ((await c.req.json().catch(() => undefined)) as unknown)
        : undefined;
    const { method, params } = (parsedBody ?? {}) as {
      method?: unknown;
      params?: { name?: unknown };
    };
    const operation =
      method === 'tools/call' ? partners.findOperation(String(params?.name)) : undefined;
    if (operation && !caller.scopes.includes(operation.scope)) {
      // Records the call and gives status 403. The client can then ask the person for the right.
      await partners.callOperation(context, operation, { caller, channel: 'mcp', input: {}, meta });
    }
    return mcp.fetch(c.req.raw, {
      authInfo: {
        // The tools do not need the token. Thus, they do not get it.
        token: '',
        clientId: caller.clientId,
        scopes: caller.scopes,
        extra: { caller, requestId: meta.requestId },
      },
      ...(parsedBody !== undefined && { parsedBody }),
    });
  });
}

/** The OpenAPI document for partners. */
function describeApi(appName: string, baseUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of partners.OPERATIONS) {
    const { method, path } = operation.http;
    const { properties = {}, required = [] } = z.toJSONSchema(operation.input, { io: 'input' });
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name as string);
    const parameter = (name: string, place: 'path' | 'query') => ({
      name,
      in: place,
      required: place === 'path' || required.includes(name),
      schema: properties[name],
    });
    const other = Object.keys(properties).filter((name) => !inPath.includes(name));
    paths[path] = {
      ...paths[path],
      [method]: {
        operationId: operation.name,
        summary: operation.title,
        description: operation.description,
        security: [{ oauth: [operation.scope] }],
        parameters: [
          ...inPath.map((name) => parameter(name, 'path')),
          ...(method === 'get' ? other.map((name) => parameter(name, 'query')) : []),
          ...(operation.hasKey
            ? [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string', minLength: 8 } }]
            : []),
        ],
        ...(method === 'post' && {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  properties: Object.fromEntries(other.map((name) => [name, properties[name]])),
                  required: required.filter((name) => !inPath.includes(name)),
                },
              },
            },
          },
        }),
        responses: {
          [operation.hasKey ? 201 : 200]: { description: 'Success. The result is in `data`.' },
          default: { description: 'An error with `error.code` and `error.message`.' },
        },
      },
    };
  }
  const auth = new URL('/api/auth/oauth2/', baseUrl).href;
  return {
    openapi: '3.1.0',
    info: { title: `${appName} partner API`, version: '1' },
    servers: [{ url: new URL(RESOURCE_PATHS.api, baseUrl).href }],
    components: {
      securitySchemes: {
        oauth: {
          type: 'oauth2',
          flows: {
            authorizationCode: {
              authorizationUrl: `${auth}authorize`,
              tokenUrl: `${auth}token`,
              refreshUrl: `${auth}token`,
              scopes: Object.fromEntries(
                partners.PARTNER_SCOPES.map((scope) => [
                  scope,
                  partners.OPERATIONS.filter((item) => item.scope === scope)
                    .map(({ name }) => name)
                    .join(', '),
                ]),
              ),
            },
          },
        },
      },
    },
    paths,
  };
}
