import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ActorIdentity } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  StrongFactorRequiredError,
  ValidationError,
} from '../src/errors.ts';
import * as core from '../src/index.ts';

const { admin, assistant, needs } = core;
const meta = { requestId: 'request-1' };
type Seen = { url: string; headers: Record<string, unknown>; body: string };

let database: TestDatabase;
let server: Server;
let endpoint: string;
let person: ActorIdentity;
let boss: ActorIdentity;
/** The requests that arrived at the provider, and its next answer. */
const seen: Seen[] = [];
let answer: unknown = {};
let status = 200;

const connector = assistant.createConnector({
  keys: { custom: 'custom-key', openai: 'openai-key' },
  allowLocal: true,
});
const options = () => ({ db: database.app, connector });
const choose = (extra: Partial<core.admin.AssistantInput> = {}, by = boss) =>
  admin.updateAssistant(
    database.app,
    by,
    connector,
    { provider: 'custom', model: 'a-model', endpoint, isEnabled: true, ...extra },
    meta,
  );
const draft = {
  type: 'service',
  title: 'Accounting system for a shop',
  description: 'We look for a team that can install a new accounting system.',
  category: 'Software',
  remote: true,
  successConditions: 'The contract is signed.',
};
const question = {
  words: 'accounting',
  type: null,
  countryCode: 'IN',
  city: 'pune',
  distanceKm: null,
  remote: null,
  publishedDays: null,
};

beforeAll(async () => {
  database = await createTestDatabase();
  person = { userId: await addUser(database), authStrength: 'password' };
  boss = { userId: await addUser(database), authStrength: 'mfa' };
  await addRole(database, boss.userId, 'global_superadmin');
  await addPlan(database, person.userId);
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      seen.push({ url: request.url ?? '', headers: request.headers, body });
      response.writeHead(status, { 'content-type': 'application/json' });
      const content = typeof answer === 'string' ? answer : JSON.stringify(answer);
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await database.drop();
});
beforeEach(() => {
  seen.length = 0;
  status = 200;
});

describe('without a provider', () => {
  it('refuses a draft, and uses a question as words', async () => {
    expect(await assistant.isAvailable(options())).toBe(false);
    await expect(assistant.draftNeed(options(), 'A shop needs help.')).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await assistant.readQuestion(options(), 'Who needs a plumber?')).toEqual({
      words: 'Who needs a plumber?',
    });
  });
});

describe('the settings', () => {
  it('belong to a global superadmin with a strong factor', async () => {
    await expect(choose({}, person)).rejects.toBeInstanceOf(StrongFactorRequiredError);
    const country = { userId: await addUser(database), authStrength: 'mfa' } as const;
    await addRole(database, country.userId, 'country_superadmin', 'IN');
    await expect(choose({}, country)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await choose()).toMatchObject({
      providers: ['openai', 'custom'],
      current: { provider: 'custom', model: 'a-model', endpoint, isEnabled: true },
    });
    const { rows } = await database.admin.query(
      `select metadata from audit_events where action = 'assistant.updated'`,
    );
    expect(rows).toEqual([{ metadata: { provider: 'custom', model: 'a-model' } }]);
  });

  it.each<[string, Partial<core.admin.AssistantInput>]>([
    ['a provider without a key', { provider: 'groq', endpoint: null }],
    ['a custom provider without an address', { endpoint: null }],
    ['an address for a provider that has its own', { provider: 'openai' }],
    ['an address with a password', { endpoint: 'https://a:b@example.com/v1' }],
    ['an address that is not http', { endpoint: 'file:///etc/passwd' }],
    ['an empty model', { model: ' ' }],
  ])('refuse %s', async (_name, input) => {
    await expect(choose(input)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('the assistant', () => {
  beforeAll(() => choose());

  it('proposes a draft and saves nothing', async () => {
    answer = draft;
    expect(await assistant.draftNeed(options(), 'My shop needs accounting.')).toEqual(draft);
    expect(seen[0]?.url).toBe('/v1/chat/completions');
    expect(seen[0]?.headers.authorization).toBe('Bearer custom-key');
    const { rows } = await database.admin.query('select count(*)::int as total from needs');
    expect(rows).toEqual([{ total: 0 }]);
  });

  it('does not send contact data, and does not give it back', async () => {
    answer = { ...draft, description: 'Call Ravi at +91 98765 00010 for the details.' };
    const text =
      'Write to ravi@example.com or call 98765 00010 22. We need help before 2027-01-31.';
    const result = await assistant.draftNeed(options(), text);
    expect(seen[0]?.body).not.toContain('ravi@example.com');
    expect(seen[0]?.body).not.toContain('98765');
    expect(seen[0]?.body).toContain('2027-01-31');
    expect(result.description).toBe('Call Ravi at [removed] for the details.');
    await assistant.readQuestion(options(), 'Is ravi@example.com here?');
    expect(seen[1]?.body).not.toContain('ravi@example.com');
  });

  it('gives an error if the provider fails or gives an incorrect answer', async () => {
    for (const value of ['not JSON', { title: 'Only a title' }]) {
      answer = value;
      await expect(assistant.draftNeed(options(), 'A shop needs help.')).rejects.toBeInstanceOf(
        ConflictError,
      );
    }
    answer = draft;
    status = 500;
    await expect(assistant.draftNeed(options(), 'A shop needs help.')).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('changes a question into filters', async () => {
    answer = question;
    expect(await assistant.readQuestion(options(), 'Accounting work in Pune?')).toEqual({
      words: 'accounting',
      country: 'IN',
      city: 'Pune',
    });
    answer = { ...question, distanceKm: 50 };
    expect(await assistant.readQuestion(options(), 'Accounting near Pune?')).toEqual({
      words: 'accounting',
      country: 'IN',
      placeId: expect.any(String),
      distanceKm: 50,
    });
    // The list of places does not have this city. Thus, it becomes a word.
    answer = { ...question, city: 'Smallville' };
    expect(await assistant.readQuestion(options(), 'Accounting in Smallville?')).toEqual({
      words: 'accounting Smallville',
      country: 'IN',
    });
  });

  it('uses the question as words if the provider fails', async () => {
    const words = 'Accounting work in Pune?';
    answer = { ...question, distanceKm: 90_000 };
    expect(await assistant.readQuestion(options(), words)).toEqual({ words });
    status = 500;
    expect(await assistant.readQuestion(options(), words)).toEqual({ words });
  });

  it('stops when a superadmin turns it off', async () => {
    await choose({ isEnabled: false });
    expect(await assistant.isAvailable(options())).toBe(false);
    await choose();
  });
});

describe('a duplicate', () => {
  it('is a public need with almost the same text', async () => {
    const create = (extra: object) =>
      needs.create(
        database.app,
        person,
        {
          ...draft,
          type: 'service',
          countryCode: 'IN',
          rewardType: 'success',
          successFee: 100_000,
          endsAt: new Date(Date.now() + 86_400_000),
          ...extra,
        },
        meta,
      );
    const publish = async (extra = {}) => {
      const { id } = await create(extra);
      await needs.submit(database.app, person, { needId: id, paymentConfirmed: true }, meta);
      return id;
    };
    const same = await publish();
    await publish({ title: 'Plumber for a hotel', description: 'The hotel has forty old baths.' });
    const next = await create({ title: 'Accounting systems for the shop' });
    const found = await assistant.findDuplicates(database.app, person, next.id);
    expect(found.map((need) => need.id)).toEqual([same]);
  });
});
