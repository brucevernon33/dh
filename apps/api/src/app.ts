import {
  type assistant,
  CLIENT_IP_HEADER,
  DomainError,
  type Identity,
  images,
  type Mailer,
  type money,
  outbox,
  partners,
  safeError,
  type search,
  UnauthenticatedError,
  uuidv7,
} from '@dh/core';
import { ActorNotActiveError, type Db } from '@dh/db';
import { OpenAPIHono } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { AGENT_PATH, addAgentAccess } from './agent-access.ts';
import { addAgentRoutes } from './agent-routes.ts';
import { createClientIp } from './client-ip.ts';
import { addDiscoveryRoutes } from './discovery-routes.ts';
import { type AppEnv, AUTH_PATH, fail, type Log } from './http.ts';
import { addImageRoutes } from './image-routes.ts';
import { createMeter, createPublicCache, hasToken } from './load.ts';
import { addMoneyRoutes } from './money-routes.ts';
import { addOpportunityRoutes } from './opportunity-routes.ts';
import { addOrganisationRoutes } from './organisation-routes.ts';
import { addPartnerAccess, isPartnerPath, missingScopeHeader } from './partner-access.ts';
import { addPartnerRoutes } from './partner-routes.ts';
import { addPromotionRoutes } from './promotion-routes.ts';
import { addReferralRoutes } from './referral-routes.ts';
import { addRoutes } from './routes.ts';
import { addSafetyRoutes } from './safety-routes.ts';

export type { Log } from './http.ts';

export type AppOptions = {
  db: Db;
  identity: Identity;
  /** Sends the codes of the consent page. */
  mailer: Mailer;
  /** Takes the payments. */
  provider: money.PaymentProvider | money.PaymentProviders;
  /** `null`: the database does the search. */
  searchIndex: search.SearchIndex | null;
  /** Connects to the AI providers that have a key. */
  connector: assistant.Connector;
  appName: string;
  /** The address of the web application. */
  baseUrl: string;
  /** Permits a webhook on this computer. Production must not use it. */
  allowLocal: boolean;
  trustedOrigins: string[];
  /** IP ranges of the proxies that can send `X-Forwarded-For`. */
  trustedProxies: string[];
  log: Log;
  /** The time that public lists stay in the cache. 0 turns the cache off. */
  cacheSeconds?: number;
  /** The number of requests at one time before the API refuses less important ones. */
  maxActiveRequests?: number;
  /** The secret of the monitoring tool. Without it, there are no measures. */
  metricsToken?: string | undefined;
};

const MAX_BODY_BYTES = 100 * 1024;
const IMAGE_PATH = /^\/api\/v1\/(me\/photo|organisations\/[^/]+\/logo)$/;
/** A provider sends no origin. Its signature proves the message. */
const WEBHOOKS = '/api/v1/webhooks/';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The query, and the links of an email, can contain a token or an email address. Do not log them. */
const logPath = (path: string) =>
  path
    .replace(/^(\/api\/auth\/reset-password)\/.+/, '$1/[token]')
    .replace(
      /^(\/api\/v1\/(?:consent|opportunity-consent|links|test-checkout))\/[^/]+/,
      '$1/[token]',
    )
    .slice(0, 200);

export function createApp(options: AppOptions) {
  const { db, identity, log } = options;
  const clientIp = createClientIp(options.trustedProxies);
  const trustedOrigins = new Set(options.trustedOrigins);

  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (result.success) return;
      const [issue] = result.error.issues;
      const place = issue?.path.join('.');
      const message = place ? `The value of ${place} is not correct.` : 'The input is not correct.';
      return fail(c, 'VALIDATION_FAILED', message);
    },
  });

  app.use(async (c, next) => {
    const start = performance.now();
    const requestId = uuidv7();
    c.set('requestId', requestId);
    await next();
    c.header('x-request-id', requestId);
    if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
    log.info(
      {
        requestId,
        method: c.req.method,
        path: logPath(c.req.path),
        status: c.res.status,
        milliseconds: Math.round(performance.now() - start),
      },
      'request',
    );
  });
  const meter = createMeter(options.maxActiveRequests ?? 100);
  app.use(meter.protect);
  app.use(
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      xFrameOptions: 'DENY',
    }),
  );
  app.use(async (c, next) => {
    const { method, path } = c.req;
    const origin = c.req.header('origin');
    const isTrusted = trustedOrigins.has(origin ?? '');
    const needsOrigin =
      isPartnerPath(path) || path === AGENT_PATH
        ? // The server of a partner or an agent sends no origin. A browser on a different page sends one.
          origin !== undefined
        : !SAFE_METHODS.has(method) && !path.startsWith(WEBHOOKS);
    if (needsOrigin && !isTrusted) {
      return fail(c, 'UNTRUSTED_ORIGIN', 'The origin of this request is not trusted.');
    }
    return next();
  });
  const limitBody = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => fail(c, 'PAYLOAD_TOO_LARGE', 'The request is too large.'),
    });
  const [small, forImage] = [limitBody(MAX_BODY_BYTES), limitBody(images.MAX_IMAGE_BYTES)];
  app.use((c, next) =>
    (c.req.method === 'PUT' && IMAGE_PATH.test(c.req.path) ? forImage : small)(c, next),
  );

  app.all(`${AUTH_PATH}*`, async (c) => {
    const headers = new Headers(c.req.raw.headers);
    // A caller must not select the address that the request limits use.
    headers.delete(CLIENT_IP_HEADER);
    const ip = clientIp(c.env?.incoming?.socket.remoteAddress, c.req.header('x-forwarded-for'));
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    const init: RequestInit = { method: c.req.method, headers };
    if (!SAFE_METHODS.has(c.req.method)) init.body = await c.req.arrayBuffer();
    return identity.handle(new Request(c.req.url, init));
  });

  app.get('/api/metrics', async (c) => {
    const token = options.metricsToken;
    // The answer does not tell if the endpoint is on.
    if (!token || !hasToken(c.req.header('authorization'), token)) {
      return fail(c, 'NOT_FOUND', 'This endpoint does not exist.');
    }
    return c.text(meter.write(await outbox.readQueues(db)));
  });
  app.use('/api/v1/*', createPublicCache(options.cacheSeconds ?? 30));

  const requireSession = createMiddleware<AppEnv>(async (c, next) => {
    const session = await identity.authenticate(c.req.raw.headers);
    if (!session) throw new UnauthenticatedError();
    c.set('session', session);
    c.set('actor', { userId: session.userId, authStrength: session.authStrength });
    await next();
  });
  // Hono also uses `/path/*` for `/path`.
  const closed = [
    'me',
    'organisations',
    'needs',
    'referrals',
    'links',
    'reviews',
    'profiles',
    'partners',
    'promotions',
    'agent-offers',
    'trades',
    'opportunities',
    'images',
  ];
  for (const path of [...closed, 'assistant', 'reports', 'admin']) {
    app.use(`/api/v1/${path}/*`, requireSession);
  }

  addRoutes(app, db, identity);
  addOrganisationRoutes(app, db);
  addImageRoutes(app, db, identity, { allowLocal: options.allowLocal });
  addReferralRoutes(app, db, options);
  addOpportunityRoutes(app, db, options);
  addDiscoveryRoutes(app, db, options);
  addMoneyRoutes(app, db, options.provider);
  addSafetyRoutes(app, db, identity);
  addPromotionRoutes(app, db, options);
  addAgentRoutes(app, db, options);
  addPartnerRoutes(app, db, options);
  // Before the partner access, which answers each other path of `/.well-known/`.
  addAgentAccess(app, options);
  addPartnerAccess(app, options);

  app.openAPIRegistry.registerComponent('securitySchemes', 'session', {
    type: 'apiKey',
    in: 'cookie',
    name: 'dh.session_token',
  });
  app.doc31('/api/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Referral engine API', version: '1' },
  });

  app.notFound((c) => fail(c, 'NOT_FOUND', 'This endpoint does not exist.'));
  app.onError((error, c) => {
    if (error instanceof partners.MissingScopeError) {
      c.header('www-authenticate', missingScopeHeader(error, c.req.path, options.baseUrl));
    }
    if (error instanceof DomainError) return fail(c, error.code, error.message);
    if (error instanceof ActorNotActiveError) {
      return fail(c, 'UNAUTHENTICATED', 'Sign in to continue.');
    }
    if (error instanceof HTTPException && (error.status === 400 || error.status === 415)) {
      return fail(c, 'VALIDATION_FAILED', 'The body must be correct JSON.');
    }
    log.error({ requestId: c.get('requestId'), error: safeError(error) }, 'The request failed.');
    return fail(c, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
