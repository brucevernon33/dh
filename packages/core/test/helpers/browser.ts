import type { Email, Identity, TextMessage } from '../../src/identity/index.ts';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';

export type Reply = { status: number; body: any; headers: Headers };

/** A browser with a cookie store. It sends requests directly to the identity module. */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #identity: Pick<Identity, 'handle'>;
  readonly #ip: string | undefined;

  constructor(identity: Pick<Identity, 'handle'>, ip = '192.0.2.1') {
    this.#identity = identity;
    this.#ip = ip;
  }

  headers(extra: Record<string, string> = {}): Headers {
    const headers = new Headers({ origin: ORIGIN, ...extra });
    if (this.#ip) headers.set('x-dh-client-ip', this.#ip);
    if (this.cookies.size > 0) {
      headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    return headers;
  }

  async send(method: string, path: string, body?: unknown): Promise<Reply> {
    const init: RequestInit = {
      method,
      headers: this.headers(body === undefined ? {} : { 'content-type': 'application/json' }),
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await this.#identity.handle(new Request(`${ORIGIN}/api/auth${path}`, init));
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = cookie.split(';');
      const [name = '', ...value] = pair.split('=');
      const removed = attributes.some((attribute) => /max-age=0$/i.test(attribute.trim()));
      if (removed) this.cookies.delete(name);
      else this.cookies.set(name, value.join('='));
    }
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: response.status, body: parsed, headers: response.headers };
  }

  post = (path: string, body: unknown = {}) => this.send('POST', path, body);
  get = (path: string) => this.send('GET', path);
}

/** Keeps the messages that the identity module sends. */
export class Outbox {
  readonly emails: Email[] = [];
  readonly texts: TextMessage[] = [];
  mailer = { send: async (email: Email) => void this.emails.push(email) };
  sms = { send: async (text: TextMessage) => void this.texts.push(text) };

  lastLink(to: string): URL {
    const link = this.emails
      .filter((item) => item.to === to)
      .map((item) => item.text.match(/https?:\/\/\S+/)?.[0])
      .findLast(Boolean);
    if (!link) throw new Error('There is no email with a link.');
    return new URL(link);
  }
  lastCode(to: string): string {
    const code = this.texts.findLast((item) => item.to === to)?.text.match(/\b\d{6}\b/)?.[0];
    if (!code) throw new Error('There is no text message with a code.');
    return code;
  }
}
