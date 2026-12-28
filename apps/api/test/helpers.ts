import { assistant, createIdentity, createTestNetworkCheck, money } from '@dh/core';
import type { TestDatabase } from '@dh/db/testing';
import { Browser, ORIGIN, Outbox, PASSWORD } from '../../../packages/core/test/helpers/browser.ts';
import { totpCode } from '../../../packages/core/test/helpers/totp.ts';
import { createApp } from '../src/app.ts';
import { createApiClient } from '../src/client/index.ts';

export { ORIGIN, PASSWORD };
export type LogLine = { level: string; data: Record<string, unknown>; message: string };

type StartOptions = {
  rateLimit?: boolean;
  cacheSeconds?: number;
  maxActiveRequests?: number;
  metricsToken?: string;
};

export function startApi(
  database: TestDatabase,
  { rateLimit = false, cacheSeconds = 0, ...load }: StartOptions = {},
) {
  const outbox = new Outbox();
  const lines: LogLine[] = [];
  const write = (level: string) => (data: object, message: string) =>
    void lines.push({ level, data: data as Record<string, unknown>, message });
  const identity = createIdentity({
    db: database.identity,
    appName: 'DH',
    baseUrl: ORIGIN,
    secret: 'test-secret-that-is-sufficiently-long-0123456789',
    trustedOrigins: [ORIGIN],
    rateLimit,
    network: createTestNetworkCheck(),
    mailer: outbox.mailer,
    sms: outbox.sms,
    log: (level, message, error) => write(level)({ error }, message),
  });
  const app = createApp({
    ...load,
    cacheSeconds,
    appName: 'DH',
    baseUrl: ORIGIN,
    allowLocal: false,
    mailer: outbox.mailer,
    provider: money.createTestProvider(ORIGIN),
    searchIndex: null,
    connector: assistant.createConnector({ keys: { openai: 'test-key' } }),
    db: database.app,
    identity,
    trustedOrigins: [ORIGIN],
    trustedProxies: ['127.0.0.1/32'],
    log: { info: write('info'), error: write('error') },
  });

  /** Sends a request as the Next.js proxy does. */
  const handle = async (request: Request) =>
    app.fetch(request, { incoming: { socket: { remoteAddress: '127.0.0.1' } } } as never);
  const send = (path: string, init: RequestInit = {}) =>
    handle(new Request(`${ORIGIN}${path}`, init));

  /** A person with a cookie store and the typed client. */
  function person() {
    const browser = new Browser({ handle });
    const client = createApiClient({
      fetch: async (path, init) => {
        const headers = browser.headers(init?.headers as Record<string, string>);
        return send(String(path), { ...init, headers });
      },
    });
    return { browser, client };
  }
  type Person = ReturnType<typeof person>;

  let counter = 0;
  /** Signs up with the real endpoints, and signs in. */
  async function member(): Promise<Person & { email: string; id: string }> {
    counter += 1;
    const email = `person${counter}@example.com`;
    const someone = person();
    await someone.browser.post('/sign-up/email', {
      name: `Person ${counter}`,
      email,
      password: PASSWORD,
      countryCode: 'IN',
      ageConfirmed: true,
    });
    const link = outbox.lastLink(email);
    await someone.browser.get(link.pathname.replace('/api/auth', '') + link.search);
    await someone.browser.post('/sign-in/email', { email, password: PASSWORD });
    const id = (await someone.client.me()).data.user.id;
    return { ...someone, email, id };
  }
  /** Sets up two-factor and signs in with it. */
  async function strongMember() {
    const someone = await member();
    const enabled = await someone.browser.post('/two-factor/enable', { password: PASSWORD });
    const code = () => ({ code: totpCode(enabled.body.totpURI) });
    await someone.browser.post('/two-factor/verify-totp', code());
    await someone.browser.post('/sign-out');
    const { email } = someone;
    await someone.browser.post('/sign-in/email', { email, password: PASSWORD });
    await someone.browser.post('/two-factor/verify-totp', code());
    return someone;
  }

  return { app, identity, lines, member, outbox, person, send, strongMember };
}
