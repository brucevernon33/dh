import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { mcp } from '@better-auth/mcp';
import { passkey } from '@better-auth/passkey';
import { type AuthStrength, type Db, schema } from '@dh/db';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { jwt, phoneNumber, twoFactor } from 'better-auth/plugins';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { NotFoundError, TooManyRequestsError } from '../errors.ts';
import { PARTNER_SCOPES } from '../partners/scopes.ts';
import { hashClientSecret } from '../partners/secrets.ts';
import { redactText, type SafeError, safeError } from '../safe-error.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { consumeLimit, limitKey } from './limits.ts';
import {
  existingAccountEmail,
  type Mailer,
  phoneCodeMessage,
  resetPasswordEmail,
  type SmsSender,
  verificationEmail,
} from './messages.ts';
import { type NetworkCheck, reserveSignUp } from './network.ts';
import {
  addTestUser,
  createPartnerGuard,
  describeClient,
  listConnections,
  type PartnerAccess,
  type PartnerChannel,
  RESOURCE_PATHS,
  removeConnection,
  resourceOf,
} from './oauth.ts';

export type { Email, Mailer, SmsSender, TextMessage } from './messages.ts';
export { createNoNetworkCheck, createTestNetworkCheck, type NetworkCheck } from './network.ts';
export {
  type PartnerAccess,
  type PartnerCaller,
  type PartnerChannel,
  RESOURCE_PATHS,
} from './oauth.ts';

/**
 * The header with the address of the client. The API sets it after it examines the proxies.
 * The API must remove this header from each request that comes in.
 */
export const CLIENT_IP_HEADER = 'x-dh-client-ip';

/** A session is fresh for 15 minutes after the sign-in. */
export const FRESH_SECONDS = 15 * 60;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const ACCESS_TOKEN_SECONDS = 10 * 60;

export type LogLevel = 'error' | 'warn';
export type IdentityOptions = {
  /** A pool with `connectionContext: 'identity'`. */
  db: Db;
  appName: string;
  /** The address that the browser uses, for example `http://localhost:3000`. */
  baseUrl: string;
  secret: string;
  trustedOrigins: string[];
  rateLimit: boolean;
  /** Finds a VPN, a proxy or the Tor network at the sign-up (rule 21.4.1). */
  network: NetworkCheck;
  mailer: Mailer;
  sms: SmsSender;
  log: (level: LogLevel, message: string, error?: SafeError) => void;
};

export type AuthenticatedSession = {
  sessionId: string;
  userId: string;
  authStrength: AuthStrength;
  createdAt: Date;
  expiresAt: Date;
};

export type SessionInfo = {
  id: string;
  authStrength: AuthStrength;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export type Identity = {
  /** Handles one request to `/api/auth/*`. */
  handle(request: Request): Promise<Response>;
  /** Reads the session from the cookie. It does not make the session longer. */
  authenticate(headers: Headers): Promise<AuthenticatedSession | null>;
  listSessions(userId: string): Promise<SessionInfo[]>;
  revokeSession(userId: string, sessionId: string): Promise<void>;
  /** Counts one use by a person. Throws a `TooManyRequestsError` above the limit. */
  limit(name: string, userId: string, limit: { max: number; windowSeconds: number }): Promise<void>;
  /** The public documents of the OAuth server. Returns 404 for all other paths. */
  discover(request: Request): Promise<Response>;
  /** Examines the token of a partner, and the state of the partner and the person. */
  authorizePartner(request: Request, channel: PartnerChannel): Promise<PartnerAccess>;
  describeClient(userId: string, clientId: string): ReturnType<typeof describeClient>;
  listConnections(userId: string): ReturnType<typeof listConnections>;
  removeConnection(userId: string, clientId: string): Promise<void>;
  /** The caller must examine the rights first: `partners.requireTestPartner`. */
  addTestUser(partner: { partnerId: string; countryCode: string }): ReturnType<typeof addTestUser>;
  /** Waits until all messages are out. Use it before the process stops. */
  flush(): Promise<void>;
};

const BASE_PATH = '/api/auth';
const API_METADATA_PATH = `/.well-known/oauth-protected-resource${RESOURCE_PATHS.api}`;
const DISCOVERY_PATHS = new Set([
  `/.well-known/oauth-authorization-server${BASE_PATH}`,
  '/.well-known/oauth-protected-resource',
  `/.well-known/oauth-protected-resource${RESOURCE_PATHS.mcp}`,
]);

/** All other endpoints of Better Auth give 404. */
const PERMITTED_PATHS = new Set([
  '/sign-up/email',
  '/sign-in/email',
  '/sign-out',
  '/get-session',
  '/verify-email',
  '/send-verification-email',
  '/request-password-reset',
  '/reset-password',
  '/change-password',
  '/update-user',
  '/revoke-other-sessions',
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/two-factor/generate-backup-codes',
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/list-user-passkeys',
  '/passkey/delete-passkey',
  '/passkey/update-passkey',
  '/phone-number/send-otp',
  '/phone-number/verify',
  // The OAuth server. A partner cannot register its own client (rule 10.7).
  '/oauth2/authorize',
  '/oauth2/consent',
  '/oauth2/token',
  '/oauth2/revoke',
  '/jwks',
]);
/** A partner calls these paths from its server, without an origin and without a cookie. */
export const OAUTH_SERVER_PATHS = ['/oauth2/token', '/oauth2/revoke'].map(
  (path) => `${BASE_PATH}${path}`,
);
const RESET_LINK = /^\/reset-password\/[A-Za-z0-9_-]+$/;

/** These paths add, change or remove a sign-in factor. */
const FACTOR_PATHS = new Set([
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/generate-backup-codes',
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/delete-passkey',
  '/passkey/update-passkey',
  '/change-password',
]);
const CODE_PATHS = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);
const EMAIL_PATHS = new Set(['/request-password-reset', '/send-verification-email']);
const PHONE_PATHS = new Set(['/phone-number/send-otp', '/phone-number/verify']);

const HOUR = 60 * 60;
const EMAIL_LIMIT = { max: 5, windowSeconds: HOUR };
const SMS_LIMIT = { max: 5, windowSeconds: HOUR };

const email = z.email().max(254);
const E164 = /^\+[1-9]\d{7,14}$/;
const signUpBody = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email,
  password: z.string(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  ageConfirmed: z.literal(true),
  callbackURL: z.string().max(2000).optional(),
  rememberMe: z.boolean().optional(),
  /** The person asks for a manual check after a refusal of the network (rule 21.4.3). */
  manualCheck: z.boolean().optional(),
});
const updateUserBody = z.strictObject({ name: z.string().trim().min(1).max(100) });
const emailBody = z.object({ email });
const sendCodeBody = z.strictObject({ phoneNumber: z.string().regex(E164) });
const verifyPhoneBody = z.strictObject({
  phoneNumber: z.string().regex(E164),
  code: z.string().regex(/^\d{6}$/),
  // Without this value, Better Auth uses the code as a sign-in.
  updatePhoneNumber: z.literal(true),
});
const passkeyIdBody = z.object({ id: z.string().refine(isUuid) });

const refuse = (
  status: 'BAD_REQUEST' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'TOO_MANY_REQUESTS',
  code: string,
  message: string,
  headers?: Record<string, string>,
) => new APIError(status, { code, message }, headers);

const invalidInput = () => refuse('BAD_REQUEST', 'INVALID_INPUT', 'The input is not correct.');

function check<Schema extends z.ZodType>(bodySchema: Schema, body: unknown): z.output<Schema> {
  const result = bodySchema.safeParse(body ?? {});
  if (!result.success) throw invalidInput();
  return result.data;
}

/** The part of the Better Auth context that the session hook uses. */
type HookContext = {
  path?: string | undefined;
  context: { session?: { session: Record<string, unknown> } | null | undefined };
} | null;

export function createIdentity(options: IdentityOptions): Identity {
  const { db, appName, log } = options;
  const { countries, passkeys, sessions, signUps, twoFactors, users } = schema;
  const pending = new Set<Promise<unknown>>();

  /** Sends a message in the background. Thus, the time of a response does not show an account. */
  function background(work: Promise<unknown>): void {
    const tracked: Promise<unknown> = work
      .catch((error: unknown) => log('error', 'A background task failed.', safeError(error)))
      .finally(() => pending.delete(tracked));
    pending.add(tracked);
  }

  async function hasStrongFactor(userId: string): Promise<boolean> {
    const [user] = await db
      .select({ twoFactor: users.twoFactorEnabled })
      .from(users)
      .where(eq(users.id, userId));
    if (user?.twoFactor) return true;
    const keys = await db
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.userId, userId))
      .limit(1);
    return keys.length > 0;
  }

  async function checkLimit(
    key: string,
    limit: { max: number; windowSeconds: number },
  ): Promise<void> {
    if (!options.rateLimit) return;
    const wait = await consumeLimit(db, key, limit);
    if (wait !== null) {
      throw refuse(
        'TOO_MANY_REQUESTS',
        'TOO_MANY_REQUESTS',
        'Too many requests. Please try again later.',
        { 'x-retry-after': String(wait) },
      );
    }
  }

  /** Our rules for the requests to Better Auth. They operate before each endpoint. */
  const before = createAuthMiddleware(async (ctx) => {
    const path = ctx.path;
    const body: unknown = ctx.body;

    if (path === '/sign-up/email') {
      if ((body as { ageConfirmed?: unknown } | undefined)?.ageConfirmed !== true) {
        throw refuse(
          'BAD_REQUEST',
          'AGE_CONFIRMATION_REQUIRED',
          'You must be 18 years old or more.',
        );
      }
      const input = check(signUpBody, body);
      // A person who has an account gets an email for each sign-up with the address.
      await checkLimit(limitKey(`email:${path}`, input.email.toLowerCase()), EMAIL_LIMIT);
      const { countryCode } = input;
      // Do this check before Better Auth looks for the address. Then the answer is always the same.
      const [country] = await db
        .select({ status: countries.status })
        .from(countries)
        .where(eq(countries.code, countryCode));
      if (country?.status !== 'active') {
        throw refuse('BAD_REQUEST', 'COUNTRY_NOT_AVAILABLE', 'This country is not available.');
      }
      const result = await reserveSignUp(options, {
        email: input.email,
        ip: ctx.headers?.get(CLIENT_IP_HEADER) ?? null,
        manualCheck: input.manualCheck ?? false,
      });
      if (result === 'blocked') {
        throw refuse(
          'FORBIDDEN',
          'NETWORK_NOT_PERMITTED',
          'You cannot sign up through a VPN, a proxy or the Tor network. Stop it and try again, or ask for a manual check.',
        );
      }
      if (result === 'full') {
        throw refuse(
          'FORBIDDEN',
          'TOO_MANY_ACCOUNTS',
          'This network has the maximum number of new accounts. Use a different network, or contact us.',
        );
      }
      // Better Auth merges this value into the request. Thus, it saves the trimmed name.
      return { context: { body: { name: input.name } } };
    }

    if (path === '/update-user') return { context: { body: check(updateUserBody, body) } };

    if (EMAIL_PATHS.has(path)) {
      const address = check(emailBody, body).email.toLowerCase();
      await checkLimit(limitKey(`email:${path}`, address), EMAIL_LIMIT);
    }

    if (PHONE_PATHS.has(path)) {
      const current = await getSessionFromCtx(ctx, { disableRefresh: true });
      if (!current) throw refuse('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue.');
      check(path === '/phone-number/verify' ? verifyPhoneBody : sendCodeBody, body);
      if (path === '/phone-number/send-otp') {
        await checkLimit(limitKey('sms', current.user.id), SMS_LIMIT);
      }
    }

    if (CODE_PATHS.has(path)) {
      const input = (body ?? {}) as { trustDevice?: unknown; disableSession?: unknown };
      // A trusted device would skip the second factor at the next sign-in.
      if (input.trustDevice || input.disableSession) throw invalidInput();
    }

    if (FACTOR_PATHS.has(path) || CODE_PATHS.has(path)) {
      const current = await getSessionFromCtx(ctx, { disableRefresh: true });
      if (!current) {
        // Without a session, a code completes a sign-in. Better Auth then checks the challenge.
        if (CODE_PATHS.has(path)) return;
        throw refuse('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue.');
      }
      if (Date.now() - new Date(current.session.createdAt).getTime() >= FRESH_SECONDS * 1000) {
        throw refuse('FORBIDDEN', 'SESSION_NOT_FRESH', 'Sign in again to change this setting.');
      }
      // A person who knows only the password must not add a factor to a protected account.
      const { authStrength } = current.session as { authStrength?: unknown };
      const isStrong = authStrength === 'mfa' || authStrength === 'passkey';
      if (!isStrong && (await hasStrongFactor(current.user.id))) {
        throw refuse(
          'FORBIDDEN',
          'STRONG_FACTOR_REQUIRED',
          'Sign in with your passkey or your two-factor code first.',
        );
      }
      if (path === '/passkey/delete-passkey' || path === '/passkey/update-passkey') {
        check(passkeyIdBody, body);
      }
    }
  });

  /**
   * Calculates the strength of a new session.
   *
   * Better Auth makes a session on these paths:
   * - `/sign-in/email`: the password only. If two-factor is on, Better Auth deletes this session
   *   and waits for the code.
   * - `/two-factor/verify-*` without a session: the code after the password.
   * - `/two-factor/verify-totp` with a session: the setup. Better Auth replaces the session.
   * - `/passkey/verify-authentication`: the passkey.
   * - `/two-factor/disable` and `/change-password`: Better Auth replaces the session.
   */
  async function strengthOfNewSession(
    userId: string,
    ctx: HookContext,
  ): Promise<{ authStrength: AuthStrength; replacedSessionId: string | null }> {
    const path = ctx?.path ?? '';
    if (path === '/passkey/verify-authentication') {
      return { authStrength: 'passkey', replacedSessionId: null };
    }
    if (path === '/sign-in/email') return { authStrength: 'password', replacedSessionId: null };

    const previous = ctx?.context.session?.session;
    if (previous) {
      const strength = previous.authStrength as AuthStrength;
      const lostFactor = path === '/two-factor/disable' && strength === 'mfa';
      return {
        authStrength: lostFactor ? 'password' : strength,
        replacedSessionId: previous.id as string,
      };
    }
    if (CODE_PATHS.has(path)) {
      // The setup of two-factor also comes to this path. A factor that is not verified in the
      // database never makes a session strong.
      const [factor] = await db
        .select({ verified: twoFactors.verified })
        .from(twoFactors)
        .where(eq(twoFactors.userId, userId));
      if (factor?.verified) return { authStrength: 'mfa', replacedSessionId: null };
    }
    return { authStrength: 'password', replacedSessionId: null };
  }

  const auth = betterAuth({
    // An OAuth request that is not correct shows this page.
    onAPIError: { errorURL: new URL('/oauth/error', options.baseUrl).href },
    appName,
    baseURL: options.baseUrl,
    basePath: BASE_PATH,
    secret: options.secret,
    trustedOrigins: options.trustedOrigins,
    telemetry: { enabled: false },
    logger: {
      level: 'warn',
      log: (level, message, ...details) => {
        const error = details.find((detail) => detail instanceof Error);
        log(
          level === 'error' ? 'error' : 'warn',
          redactText(String(message)),
          error ? safeError(error) : undefined,
        );
      },
    },
    database: drizzleAdapter(db, {
      provider: 'pg',
      transaction: true,
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
        twoFactor: schema.twoFactors,
        passkey: schema.passkeys,
        rateLimit: schema.rateLimits,
        jwks: schema.jwks,
        oauthClient: schema.oauthClients,
        oauthResource: schema.oauthResources,
        oauthClientResource: schema.oauthClientResources,
        oauthRefreshToken: schema.oauthRefreshTokens,
        oauthAccessToken: schema.oauthAccessTokens,
        oauthConsent: schema.oauthConsents,
        oauthClientAssertion: schema.oauthClientAssertions,
      },
    }),
    user: {
      additionalFields: {
        countryCode: { type: 'string', required: true, input: true },
        ageConfirmed: { type: 'boolean', required: true, input: true, returned: false },
        status: { type: 'string', required: false, input: false, defaultValue: 'active' },
      },
    },
    session: {
      expiresIn: SESSION_SECONDS,
      updateAge: 24 * HOUR,
      freshAge: FRESH_SECONDS,
      // Each request reads the database. Thus, a suspension operates immediately.
      cookieCache: { enabled: false },
      additionalFields: {
        authStrength: { type: 'string', required: false, input: false, defaultValue: 'password' },
        replacedSessionId: { type: 'string', required: false, input: false, returned: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: HOUR,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        options.mailer.send(resetPasswordEmail(appName, user.email, url)),
      // The answer for an address that exists must agree with the answer for a new user.
      // These are the values that the database gives to a new user.
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        ...additionalFields,
        twoFactorEnabled: false,
        phoneNumber: null,
        phoneNumberVerified: false,
        id,
      }),
      onExistingUserSignUp: async ({ user }) =>
        options.mailer.send(
          existingAccountEmail(appName, user.email, new URL('/sign-in', options.baseUrl).href),
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: HOUR,
      // Better Auth waits for this function on `/send-verification-email`.
      sendVerificationEmail: async ({ user, url }) =>
        background(options.mailer.send(verificationEmail(appName, user.email, url))),
    },
    plugins: [
      twoFactor({ issuer: appName }),
      passkey({
        rpID: new URL(options.baseUrl).hostname,
        rpName: appName,
        origin: options.trustedOrigins,
        // The authenticator must check the person. Thus, a passkey is a strong factor alone.
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 5 * 60,
        allowedAttempts: 3,
        phoneNumberValidator: (value) => E164.test(value),
        // The database gets only the start of the number (rule 21.3.6).
        callbackOnVerification: async ({ phoneNumber: number, user }) => {
          await db.execute(
            sql`select app.check_phone_country(${user.id}::uuid, ${number.slice(1, 4)})`,
          );
        },
        sendOTP: ({ phoneNumber: to, code }) =>
          options.sms.send(phoneCodeMessage(appName, to, code)),
      }),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: '/oauth/start',
        consentPage: '/oauth/consent',
        resource: resourceOf(options.baseUrl, 'mcp'),
        resources: [resourceOf(options.baseUrl, 'api')],
        // An administrator approves each client. A client can then use both resources.
        enforcePerClientResources: false,
        scopes: [...PARTNER_SCOPES, 'offline_access'],
        grantTypes: ['authorization_code', 'refresh_token'],
        accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
        // Nobody can manage clients or resources through Better Auth.
        clientPrivileges: () => false,
        resourcePrivileges: () => false,
        storeClientSecret: { hash: async (secret) => hashClientSecret(secret) },
      }),
    ],
    rateLimit: {
      enabled: options.rateLimit,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/sign-up/email': { window: 60, max: 5 },
        '/passkey/verify-authentication': { window: 60, max: 10 },
        '/two-factor/*': { window: 60, max: 10 },
        '/phone-number/*': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 5 },
        '/send-verification-email': { window: 60, max: 5 },
        '/reset-password': { window: 60, max: 10 },
        // The browser calls this for each page. It changes nothing.
        '/get-session': false,
        // The server of a partner sends the requests of many persons.
        '/oauth2/token': { window: 60, max: 600 },
        '/jwks': false,
      },
    },
    advanced: {
      cookiePrefix: 'dh',
      useSecureCookies: options.baseUrl.startsWith('https://'),
      // Better Auth skips these checks in a test environment. Set them, so all environments agree.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER], ipv6Subnet: 64 },
      database: { generateId: () => uuidv7() },
      backgroundTasks: { handler: background },
    },
    hooks: { before },
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            const [user] = await db
              .select({ status: users.status })
              .from(users)
              .where(eq(users.id, session.userId));
            // A database trigger has the same rule for a simultaneous suspension.
            if (user?.status !== 'active') {
              throw refuse('FORBIDDEN', 'ACCOUNT_UNAVAILABLE', 'This account is not available.');
            }
            const [signUp] = await db
              .select({ status: signUps.status })
              .from(signUps)
              .where(eq(signUps.userId, session.userId));
            if (signUp && signUp.status !== 'approved') {
              throw refuse(
                'FORBIDDEN',
                'ACCOUNT_WAITS',
                'An administrator must examine this account first. You get an email after that.',
              );
            }
            const strength = await strengthOfNewSession(session.userId, ctx as HookContext);
            return { data: { ...session, ...strength } };
          },
        },
      },
    },
  });

  return {
    async discover(request) {
      const { pathname } = new URL(request.url);
      const url = new URL(pathname, options.baseUrl);
      if (pathname === API_METADATA_PATH) {
        return Response.json({
          resource: resourceOf(options.baseUrl, 'api'),
          authorization_servers: [new URL(BASE_PATH, options.baseUrl).href],
          bearer_methods_supported: ['header'],
          scopes_supported: PARTNER_SCOPES,
        });
      }
      if (!DISCOVERY_PATHS.has(pathname)) {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      return auth.handler(new Request(url));
    },
    authorizePartner: createPartnerGuard(db, auth, options.baseUrl),
    describeClient: (userId, clientId) => describeClient(db, userId, clientId),
    listConnections: (userId) => listConnections(db, userId),
    removeConnection: (userId, clientId) => removeConnection(db, userId, clientId),
    async addTestUser(partner) {
      const { password } = await auth.$context;
      return addTestUser(db, password.hash, partner);
    },

    async handle(request) {
      const { pathname } = new URL(request.url);
      const path = pathname.startsWith(`${BASE_PATH}/`) ? pathname.slice(BASE_PATH.length) : '';
      if (!PERMITTED_PATHS.has(path) && !RESET_LINK.test(path)) {
        return Response.json(
          { code: 'NOT_FOUND', message: 'This endpoint does not exist.' },
          { status: 404 },
        );
      }
      return auth.handler(request);
    },

    async authenticate(headers) {
      const result = await auth.api.getSession({ headers, query: { disableRefresh: true } });
      if (result?.user.status !== 'active') return null;
      const { session } = result;
      return {
        sessionId: session.id,
        userId: session.userId,
        authStrength: session.authStrength as AuthStrength,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
      };
    },

    listSessions(userId) {
      return db
        .select({
          id: sessions.id,
          authStrength: sessions.authStrength,
          ipAddress: sessions.ipAddress,
          userAgent: sessions.userAgent,
          createdAt: sessions.createdAt,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())))
        .orderBy(desc(sessions.id))
        .limit(100);
    },

    async revokeSession(userId, sessionId) {
      if (!isUuid(sessionId)) throw new NotFoundError();
      const removed = await db
        .delete(sessions)
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
        .returning({ id: sessions.id });
      if (removed.length === 0) throw new NotFoundError();
    },

    async limit(name, userId, limit) {
      if (!options.rateLimit) return;
      const wait = await consumeLimit(db, limitKey(name, userId), limit);
      if (wait !== null) throw new TooManyRequestsError(wait);
    },
    async flush() {
      await Promise.allSettled([...pending]);
    },
  };
}
