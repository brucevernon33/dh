import type { ActorIdentity } from '@dh/db';
import {
  addAgent,
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError } from '../src/errors.ts';
import { admin, type Email, moderation, notifications, opportunities } from '../src/index.ts';

let database: TestDatabase;
const meta = { requestId: 'request-1' };
const mails: Email[] = [];
const mailer = { send: async (email: Email) => void mails.push(email) };
const options = { appName: 'dh', baseUrl: 'http://localhost:3000' };
let count = 0;
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;

async function member(withPlan = true): Promise<ActorIdentity & { userId: string }> {
  count += 1;
  const userId = await addUser(database, { email: `person${count}@example.com` });
  if (withPlan) await addPlan(database, userId);
  return { userId, authStrength: 'password' };
}
const input = (person: { name: string; email: string } | null = null) => ({
  title: 'A finance lead looks for a job',
  description: 'Nine years of work in a large company.',
  category: 'Finance',
  city: 'Pune',
  endsAt: new Date(Date.now() + 20 * 86_400_000),
  person,
  permissionConfirmed: true,
});
const person = () => {
  count += 1;
  return { name: 'Ravi Kumar', email: `ravi${count}@example.com` };
};
async function need(authorId: string): Promise<string> {
  const [row] = await query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, success_conditions, currency, ends_at, status, published_at,
       payment_confirmed_at)
     values ($1, 'job', 'A finance lead', 'We look for a finance lead', 'Finance', 'IN', 'success',
       1000, 'The contract is signed', 'INR', now() + interval '30 days', 'published', now(), now())
     returning id`,
    [authorId],
  );
  return row.id;
}
/** Sends the messages of the outbox about one opportunity. */
async function deliver(id: string) {
  const rows = await query(
    `select id, topic, payload from outbox_events where payload->>'opportunityId' = $1 order by id`,
    [id],
  );
  for (const event of rows)
    await notifications.deliver(database.app, event, { ...options, mailer });
}
async function decide(id: string, decision: 'give' | 'refuse' | 'remove') {
  const token = opportunities.opportunityToken(id);
  await opportunities.requestOpportunityCode(database.app, token, { mailer, appName: 'dh' });
  const code = /\b\d{6}\b/.exec(mails.at(-1)?.text ?? '')?.[0] ?? '';
  return opportunities.decideOpportunityConsent(database.app, token, { code, decision });
}
const get = (actor: ActorIdentity, id: string) => opportunities.get(database.app, actor, id);

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());

describe('an opportunity about a person (rules 2.3 and 5.4 to 5.6)', () => {
  it('stays hidden until the person gives consent', async () => {
    const [author, other] = [await member(), await member()];
    const candidate = person();
    const { id, status } = await opportunities.create(database.app, author, input(candidate));
    expect(status).toBe('waiting');
    await expect(get(other, id)).rejects.toThrow(NotFoundError);
    expect(
      (await opportunities.list(database.app, other, {})).items.map((o) => o.id),
    ).not.toContain(id);

    await deliver(id);
    const mail = mails.find(({ to }) => to === candidate.email);
    expect(mail?.text).toContain(`/consent/opportunity/${opportunities.opportunityToken(id)}`);
    expect(mail?.text).not.toContain('Nine years');

    const view = await decide(id, 'give');
    expect(view).toMatchObject({ status: 'public', actions: ['remove'] });
    const shown = await get(other, id);
    expect(shown).toMatchObject({ isAuthor: false, permissions: { request: true, stop: false } });
    expect(JSON.stringify(shown)).not.toMatch(/ravi/i);
    expect((await opportunities.list(database.app, other, {})).items.map((o) => o.id)).toContain(
      id,
    );
  });

  it('stops when the person removes the consent, and the data goes away', async () => {
    const [author, requester] = [await member(), await member(false)];
    const { id } = await opportunities.create(database.app, author, input(person()));
    await decide(id, 'give');
    const needId = await need(requester.userId);
    const asked = await opportunities.request(database.app, requester, { id, needId });
    expect(await decide(id, 'remove')).toMatchObject({ status: 'stopped', consentRemoved: true });
    expect(
      await query('select 1 from opportunity_candidates where opportunity_id = $1', [id]),
    ).toEqual([]);
    await expect(
      opportunities.answer(
        database.app,
        author,
        { id, requestId: asked.id, accept: true, permissionConfirmed: true },
        meta,
      ),
    ).rejects.toThrow(ConflictError);
    await expect(get(await member(), id)).rejects.toThrow(NotFoundError);
  });

  it('refuses a wrong code and a link that does not exist', async () => {
    const { id } = await opportunities.create(database.app, await member(), input(person()));
    const token = opportunities.opportunityToken(id);
    await opportunities.requestOpportunityCode(database.app, token, { mailer, appName: 'dh' });
    const good = /\b\d{6}\b/.exec(mails.at(-1)?.text ?? '')?.[0] ?? '';
    const wrong = good === '111111' ? '222222' : '111111';
    const answer = (code: string) =>
      opportunities.decideOpportunityConsent(database.app, token, { code, decision: 'give' });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(answer(wrong)).rejects.toThrow('not correct');
    }
    await expect(answer(good)).rejects.toThrow('not correct');
    await expect(opportunities.viewOpportunityConsent(database.app, 'unknown')).rejects.toThrow(
      NotFoundError,
    );
  });

  it('becomes a referral when the author accepts a request', async () => {
    const [author, requester] = [await member(), await member(false)];
    const candidate = person();
    const { id } = await opportunities.create(database.app, author, input(candidate));
    await decide(id, 'give');
    const needId = await need(requester.userId);
    expect(await opportunities.listOpenNeeds(database.app, requester)).toEqual([
      { id: needId, title: 'A finance lead' },
    ]);
    const { id: requestId } = await opportunities.request(database.app, requester, { id, needId });
    await expect(opportunities.request(database.app, requester, { id, needId })).rejects.toThrow(
      'You asked',
    );
    await expect(opportunities.request(database.app, author, { id, needId })).rejects.toThrow(
      ForbiddenError,
    );
    const accept = (by: ActorIdentity) =>
      opportunities.answer(
        database.app,
        by,
        { id, requestId, accept: true, permissionConfirmed: true },
        meta,
      );
    await expect(accept(requester)).rejects.toThrow(ForbiddenError);
    const { referralId } = await accept(author);
    // The person must also agree to this need.
    expect(
      await query('select status, referrer_id from referrals where id = $1', [referralId]),
    ).toEqual([{ status: 'sent', referrer_id: author.userId }]);
    expect((await get(requester, id)).requests).toMatchObject([{ status: 'accepted' }]);
    await expect(accept(author)).rejects.toThrow('has an answer');
  });
});

describe('the limits of an opportunity', () => {
  it('is public immediately without a person, and needs a plan', async () => {
    const created = await opportunities.create(database.app, await member(), input());
    expect(created.status).toBe('public');
    await expect(
      opportunities.create(database.app, await member(false), input()),
    ).rejects.toThrow();
  });

  it('refuses contact data, the name in the text and a missing permission', async () => {
    const author = await member();
    const create = (change: object) =>
      opportunities.create(database.app, author, { ...input(person()), ...change });
    await expect(create({ description: 'Write to me at a@b.example now' })).rejects.toThrow(
      'must not contain',
    );
    await expect(create({ description: 'Ravi Kumar has nine years of work' })).rejects.toThrow(
      'name of the person',
    );
    await expect(create({ permissionConfirmed: false })).rejects.toThrow('18 or older');
    await expect(create({ endsAt: new Date(Date.now() + 92.1 * 86_400_000) })).rejects.toThrow(
      'last day',
    );
  });

  it('stays open until the end of day 90 in each time zone', async () => {
    const endsAt = new Date(Date.now() + 91.6 * 86_400_000);
    const saved = await opportunities.create(database.app, await member(), {
      ...input(person()),
      endsAt,
    });
    expect(saved.endsAt).toEqual(endsAt);
  });

  it('ends when nobody answers for 14 days', async () => {
    const { id } = await opportunities.create(database.app, await member(), input(person()));
    await query(`update opportunities set created_at = now() - interval '15 days' where id = $1`, [
      id,
    ]);
    expect(await opportunities.closeOld(database.app)).toBe(1);
    expect(await query('select status, stopped_by from opportunities where id = $1', [id])).toEqual(
      [{ status: 'stopped', stopped_by: 'system' }],
    );
    expect(await opportunities.closeOld(database.app)).toBe(0);
  });

  it('refuses the open requests when it stops, and tells the requester one time', async () => {
    const [author, requester] = [await member(), await member()];
    const { id } = await opportunities.create(database.app, author, input());
    const needId = await need(requester.userId);
    await opportunities.request(database.app, requester, { id, needId });
    await opportunities.stop(database.app, author, id);
    expect(await get(requester, id)).toMatchObject({
      status: 'stopped',
      requests: [{ needId, status: 'refused' }],
    });
    const events = await query(
      `select payload from outbox_events
       where topic = 'opportunity.closed' and payload->>'opportunityId' = $1`,
      [id],
    );
    expect(events).toEqual([{ payload: { userId: requester.userId, opportunityId: id } }]);
    await deliver(id);
    expect(mails.at(-1)?.text).toContain('stopped before your request got an answer');
    await expect(
      opportunities.request(database.app, requester, { id, needId: await need(requester.userId) }),
    ).rejects.toThrow(ConflictError);
  });

  it('can be reported, hidden and restored', async () => {
    const [author, reader] = [await member(), await member()];
    const boss: ActorIdentity = { userId: await addUser(database), authStrength: 'mfa' };
    await addRole(database, boss.userId, 'global_superadmin');
    const { id } = await opportunities.create(database.app, author, input());
    await moderation.report(database.app, reader, { type: 'opportunity', id, reason: 'spam' });
    const reason = 'This text is an advertisement';
    const removal = await admin.removeItem(
      database.app,
      boss,
      { type: 'opportunity', id, kind: 'hidden', reason },
      meta,
    );
    await expect(get(reader, id)).rejects.toThrow(NotFoundError);
    expect((await get(author, id)).isHidden).toBe(true);
    await admin.restoreItem(database.app, boss, { id: removal.id, reason }, meta);
    expect((await get(reader, id)).isHidden).toBe(false);

    await admin.removeItem(
      database.app,
      boss,
      { type: 'user', id: author.userId, kind: 'deleted', reason },
      meta,
    );
    await expect(get(reader, id)).rejects.toThrow(NotFoundError);
  });
});

describe('a report about an agent (rule 17.1)', () => {
  it('goes to the moderators, and closes when a superadmin stops the agent', async () => {
    const [owner, reader] = [await member(), await member()];
    const boss: ActorIdentity = { userId: await addUser(database), authStrength: 'mfa' };
    await addRole(database, boss.userId, 'global_superadmin');
    const agentId = await addAgent(database, owner.userId, { isSeller: true });
    await query(
      `insert into agent_offers (agent_id, country_code, title, description, category, limits,
         price, currency, time_limit_minutes, checks)
       values ($1, 'IN', 'A text', 'A text', 'text', 'None', 500, 'INR', 60,
         '[{"field":"summary","kind":"text","min":10}]')`,
      [agentId],
    );
    const report = (by: ActorIdentity) =>
      moderation.report(database.app, by, { type: 'agent', id: agentId, reason: 'spam' });
    await report(reader);
    await expect(report(owner)).rejects.toThrow('your own item');
    const open = async () =>
      (await admin.listReports(database.app, boss, { status: 'open' })).items.filter(
        ({ itemId }) => itemId === agentId,
      );
    expect(await open()).toMatchObject([{ type: 'agent', reason: 'spam' }]);
    const reason = 'The offer is an advertisement';
    await expect(
      admin.removeItem(
        database.app,
        boss,
        { type: 'agent', id: agentId, kind: 'deleted', reason },
        meta,
      ),
    ).rejects.toThrow('Stop the agent');
    await admin.stopAgent(database.app, boss, { id: agentId, reason }, meta);
    expect(await open()).toEqual([]);
    // A stopped agent is not public.
    await expect(report(await member())).rejects.toThrow(NotFoundError);
  });
});

describe('the opportunities that are related to a need', () => {
  /** Each test has its own category, so that it does not find the rows of another test. */
  async function needIn(userId: string, category: string, title = 'Zebra quilt') {
    const id = await need(userId);
    await query('update needs set category = $2, title = $3 where id = $1', [id, category, title]);
    return id;
  }
  const offer = async (category: string, title = 'Somebody can help you', author?: ActorIdentity) =>
    (
      await opportunities.create(database.app, author ?? (await member()), {
        ...input(),
        category,
        title,
      })
    ).id;
  const related = async (actor: ActorIdentity, needId: string) =>
    (await opportunities.listRelated(database.app, actor, needId)).map(({ id }) => id);

  it('have the same category or almost the same title', async () => {
    const requester = await member(false);
    const needId = await needIn(requester.userId, 'Harbour work', 'Crane driver for the harbour');
    const byCategory = await offer('harbour WORK');
    const byTitle = await offer('Transport', 'Crane driver for a harbour');
    await offer('Cooking');
    expect(await related(requester, needId)).toEqual([byTitle, byCategory]);
  });

  it('are three or fewer, and the newest are first', async () => {
    const requester = await member(false);
    const needId = await needIn(requester.userId, 'Beekeeping');
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) ids.push(await offer('Beekeeping'));
    expect(await related(requester, needId)).toEqual(ids.slice(1).reverse());
  });

  it('do not contain an opportunity that the requester cannot use', async () => {
    const requester = await member();
    const needId = await needIn(requester.userId, 'Glass work');
    await offer('Glass work', 'My own opportunity', requester);
    const [asked, hidden, old, foreign] = [
      await offer('Glass work'),
      await offer('Glass work'),
      await offer('Glass work'),
      await offer('Glass work'),
    ];
    const waiting = await opportunities.create(database.app, await member(), {
      ...input(person()),
      category: 'Glass work',
    });
    expect(waiting.status).toBe('waiting');
    await opportunities.request(database.app, requester, { id: asked, needId });
    await query('update opportunities set hidden_at = now() where id = $1', [hidden]);
    await query(`update opportunities set ends_at = now() - interval '1 hour' where id = $1`, [
      old,
    ]);
    await query(`update opportunities set country_code = 'US' where id = $1`, [foreign]);
    expect(await related(requester, needId)).toEqual([]);
  });

  it('do not contain an opportunity of a member of the organisation', async () => {
    const [requester, colleague] = [await member(), await member()];
    const needId = await needIn(requester.userId, 'Clock repair');
    const fromColleague = await offer('Clock repair', undefined, colleague);
    expect(await related(requester, needId)).toEqual([fromColleague]);
    const [organisation] = await query(
      `insert into organisations (name, country_code) values ('Clocks', 'IN') returning id`,
    );
    for (const [userId, role] of [
      [requester.userId, 'owner'],
      [colleague.userId, 'poster'],
    ]) {
      await query(
        'insert into organisation_members (organisation_id, user_id, role) values ($1, $2, $3)',
        [organisation.id, userId, role],
      );
    }
    await query('update needs set organisation_id = $2 where id = $1', [needId, organisation.id]);
    expect(await related(requester, needId)).toEqual([]);
  });

  it('are only for the requester of an open need', async () => {
    const [requester, other] = [await member(false), await member(false)];
    const needId = await needIn(requester.userId, 'Rope making');
    await offer('Rope making');
    await expect(related(other, needId)).rejects.toThrow(NotFoundError);
    expect(await related(requester, needId)).toHaveLength(1);
    await query(`update needs set ends_at = now() - interval '1 hour' where id = $1`, [needId]);
    expect(await related(requester, needId)).toEqual([]);
  });
});
