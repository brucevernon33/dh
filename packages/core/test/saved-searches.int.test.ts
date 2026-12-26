import type { ActorIdentity } from '@dh/db';
import { addPlan, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors.ts';
import * as core from '../src/index.ts';
import { Outbox } from './helpers/browser.ts';

const { needs, notifications, organisations, search } = core;
const meta = { requestId: 'request-1' };
const outbox = new Outbox();
const app = { appName: 'DH', baseUrl: 'http://localhost:3000', mailer: outbox.mailer };

let database: TestDatabase;
let author: ActorIdentity;
let reader: ActorIdentity;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const person = async (email?: string): Promise<ActorIdentity> => ({
  userId: await addUser(database, email ? { email } : {}),
  authStrength: 'password',
});
const save = (by: ActorIdentity, filters: core.search.SearchFilters, alerts = true) =>
  search.saved.create(database.app, by, { name: 'My search', filters, alerts });
async function publish(extra: Partial<core.needs.NeedInput> = {}) {
  const need = await needs.create(
    database.app,
    author,
    {
      type: 'service',
      title: 'Accounting system for a shop',
      description: 'A usual description.',
      category: 'Software',
      countryCode: 'IN',
      remote: false,
      rewardType: 'success',
      successFee: 100_000,
      successConditions: 'The contract is signed.',
      endsAt: new Date(Date.now() + 86_400_000),
      ...extra,
    },
    meta,
  );
  await needs.submit(database.app, author, { needId: need.id, paymentConfirmed: true }, meta);
  return need.id;
}
const alerted = async (needId: string) =>
  (await query('select user_id from search_alerts where need_id = $1', [needId])).map(
    (row) => row.user_id,
  );

beforeAll(async () => {
  database = await createTestDatabase();
  author = await person();
  reader = await person('reader@example.com');
  await addPlan(database, author.userId);
});
afterAll(() => database.drop());
beforeEach(() => query('delete from saved_searches'));

describe('a saved search', () => {
  it('belongs to one person, who can change its alerts and remove it', async () => {
    const saved = await save(reader, { words: ' accounting ', country: 'IN' });
    expect(saved).toMatchObject({
      name: 'My search',
      filters: { words: 'accounting', country: 'IN' },
      alerts: true,
    });
    const change = { id: saved.id, alerts: false };
    await expect(search.saved.setAlerts(database.app, author, change)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(search.saved.remove(database.app, author, saved.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await search.saved.setAlerts(database.app, reader, change)).alerts).toBe(false);
    expect(await search.saved.list(database.app, author)).toEqual([]);
    expect(await search.saved.list(database.app, reader)).toHaveLength(1);
    await search.saved.remove(database.app, reader, saved.id);
    expect(await search.saved.list(database.app, reader)).toEqual([]);
  });

  it('refuses incorrect filters and more than 20 searches', async () => {
    await expect(save(reader, { distanceKm: 5 })).rejects.toBeInstanceOf(ValidationError);
    const results = await Promise.allSettled(
      Array.from({ length: 22 }, () => save(reader, { type: 'job' })),
    );
    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(2);
    expect(refused[0]?.reason).toBeInstanceOf(ConflictError);
  });
});

describe('an alert', () => {
  it('goes one time to each person with a search that agrees', async () => {
    const quiet = await person();
    const other = await person();
    await save(reader, { words: 'account', country: 'IN' });
    await save(reader, { type: 'service' });
    await save(author, { type: 'service' });
    await save(quiet, { type: 'service' }, false);
    await save(other, { words: 'plumber' });
    await save(other, { type: 'service', country: 'US' });
    const needId = await publish();
    expect(await search.sendAlerts(database.app, needId)).toBe(1);
    expect(await search.sendAlerts(database.app, needId)).toBe(0);
    expect(await alerted(needId)).toEqual([reader.userId]);

    await core.outbox.publishPending(database.app, (event) =>
      notifications.deliver(database.app, event, app),
    );
    const emails = outbox.emails.filter((email) => email.to === 'reader@example.com');
    expect(emails).toHaveLength(1);
    expect(emails[0]?.text).toContain(`/needs/${needId}`);
    expect(emails[0]?.text).not.toContain('Accounting');
  });

  it('does not go to a member of the organisation that has the need', async () => {
    const input = { name: 'Acme', countryCode: 'IN' };
    const organisation = await organisations.create(database.app, author, input, meta);
    const member = await person();
    const former = await person();
    const add = `insert into organisation_members (organisation_id, user_id, role, removed_at)
      values ($1, $2, 'viewer', $3)`;
    await query(add, [organisation.id, member.userId, null]);
    await query(add, [organisation.id, former.userId, new Date()]);
    await save(member, {});
    await save(former, {});
    const needId = await publish({ organisationId: organisation.id });
    await needs.approve(database.app, author, needId, meta);
    expect(await search.sendAlerts(database.app, needId)).toBe(1);
    expect(await alerted(needId)).toEqual([former.userId]);
  });

  it('does not go out for a need that is closed', async () => {
    await save(reader, {});
    const needId = await publish();
    await needs.close(database.app, author, needId, meta);
    expect(await search.sendAlerts(database.app, needId)).toBe(0);
  });

  it('goes to one person a maximum of 10 times in one day', async () => {
    const busy = await person();
    await save(busy, { type: 'job' });
    let sent = 0;
    for (let count = 0; count < 12; count += 1) {
      sent += await search.sendAlerts(database.app, await publish({ type: 'job' }));
    }
    expect(sent).toBe(10);
  });
});
