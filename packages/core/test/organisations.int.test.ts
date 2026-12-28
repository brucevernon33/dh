import type { ActorIdentity } from '@dh/db';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import { admin, notifications, organisations } from '../src/index.ts';

const meta = { requestId: 'request-1' };
let database: TestDatabase;
let count = 0;
type Person = ActorIdentity & { email: string };
let owner: Person;
let guest: Person;
let id: string;

const person = async (emailVerified = true): Promise<Person> => {
  count += 1;
  const email = `member${count}@example.com`;
  const userId = await addUser(database, { email, emailVerified, name: `Member ${count}` });
  return { userId, authStrength: 'password', email };
};
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const invite = (email: string, role: organisations.MemberRole, by: Person = owner) =>
  organisations.invite(database.app, by, id, { email, role }, meta);
const answer = (who: Person, invitationId: string, accept = true) =>
  organisations.answerInvitation(database.app, who, invitationId, accept, meta);
const members = (who: Person = owner) => organisations.members(database.app, who, id);
const memberId = async (who: Person) =>
  (await members()).find((member) => member.userId === who.userId)?.id as string;
const join = async (role: organisations.MemberRole) => {
  const someone = await person();
  await answer(someone, (await invite(someone.email, role)).id);
  return someone;
};

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());
beforeEach(async () => {
  owner = await person();
  guest = await person();
  const input = { name: 'Acme', countryCode: 'IN' };
  id = (await organisations.create(database.app, owner, input, meta)).id;
});

describe('an invitation', () => {
  it('makes the invited person a member with the selected role', async () => {
    const { id: invitationId } = await invite(guest.email.toUpperCase(), 'poster');
    expect(await organisations.myInvitations(database.app, guest)).toMatchObject([
      { id: invitationId, organisationName: 'Acme', role: 'poster' },
    ]);
    await answer(guest, invitationId);
    expect(await organisations.get(database.app, guest, id)).toMatchObject({
      memberRole: 'poster',
    });
    expect((await members(guest)).map(({ name, role }) => [name, role])).toEqual([
      [`Member ${count - 1}`, 'owner'],
      [`Member ${count}`, 'poster'],
    ]);
    await expect(answer(guest, invitationId)).rejects.toBeInstanceOf(NotFoundError);
    // The address is not necessary after the answer.
    expect(
      await query('select email, status from organisation_invitations where id = $1', [
        invitationId,
      ]),
    ).toEqual([{ email: null, status: 'accepted' }]);
  });

  it('is only for the person with the verified address', async () => {
    const other = await person();
    const { id: invitationId } = await invite(guest.email, 'admin');
    await expect(answer(other, invitationId)).rejects.toBeInstanceOf(NotFoundError);
    expect(await organisations.myInvitations(database.app, other)).toEqual([]);
    const unverified = await person(false);
    const { id: second } = await invite(unverified.email, 'admin');
    expect(await organisations.myInvitations(database.app, unverified)).toEqual([]);
    await expect(answer(unverified, second)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('ends after a refusal, a cancellation and 14 days', async () => {
    await answer(guest, (await invite(guest.email, 'buyer')).id, false);
    const cancelled = await invite(guest.email, 'buyer');
    await organisations.cancelInvitation(database.app, owner, id, cancelled.id, meta);
    await expect(answer(guest, cancelled.id)).rejects.toBeInstanceOf(NotFoundError);
    const old = await invite(guest.email, 'buyer');
    await query(
      `update organisation_invitations set expires_at = now() - interval '1 second' where id = $1`,
      [old.id],
    );
    await expect(answer(guest, old.id)).rejects.toBeInstanceOf(NotFoundError);
    // An old invitation does not prevent a new one.
    await invite(guest.email, 'buyer');
    expect(await organisations.invitations(database.app, owner, id)).toMatchObject([
      { email: guest.email, role: 'buyer' },
    ]);
  });

  it('is refused if the person is a member or has an invitation', async () => {
    await invite(guest.email, 'viewer');
    await expect(invite(guest.email, 'admin')).rejects.toBeInstanceOf(ConflictError);
    const member = await join('viewer');
    await expect(invite(member.email, 'admin')).rejects.toBeInstanceOf(ConflictError);
    await expect(invite('not-an-address', 'admin')).rejects.toBeInstanceOf(ValidationError);
  });

  it('comes only from an owner', async () => {
    const admin = await join('admin');
    await expect(invite('x@example.com', 'viewer', admin)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(invite('x@example.com', 'viewer', guest)).rejects.toBeInstanceOf(NotFoundError);
    await expect(organisations.invitations(database.app, admin, id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('sends one email without the name of the organisation', async () => {
    const { id: invitationId } = await invite('new.person@example.com', 'viewer');
    const [event] = await query(
      `select id, topic, payload from outbox_events where payload->>'invitationId' = $1`,
      [invitationId],
    );
    const sent: { to: string; text: string }[] = [];
    const mailer = { send: async (email: never) => void sent.push(email) };
    const options = { appName: 'DH', baseUrl: 'https://dh.example', mailer };
    await notifications.deliver(database.app, event, options);
    await notifications.deliver(database.app, event, options);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('new.person@example.com');
    expect(sent[0]?.text).toContain('https://dh.example/organisations');
    expect(sent[0]?.text).not.toContain('Acme');
  });
});

describe('the members', () => {
  it('get a new role from an owner only', async () => {
    const member = await join('viewer');
    const change = async (by: Person, who: Person, role: organisations.MemberRole) =>
      organisations.changeRole(database.app, by, id, await memberId(who), role, meta);
    await change(owner, member, 'finance');
    expect((await organisations.get(database.app, member, id)).memberRole).toBe('finance');
    await expect(change(member, member, 'owner')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(change(owner, owner, 'admin')).rejects.toBeInstanceOf(ConflictError);
    await change(owner, member, 'owner');
    await change(member, owner, 'admin');
    expect((await organisations.get(database.app, owner, id)).memberRole).toBe('admin');
  });

  it('can go, but the last owner stays', async () => {
    const member = await join('poster');
    const other = await join('poster');
    const remove = async (by: Person, who: Person) =>
      organisations.removeMember(database.app, by, id, await memberId(who), meta);
    await expect(remove(member, other)).rejects.toBeInstanceOf(ForbiddenError);
    await remove(member, member);
    await remove(owner, other);
    await expect(organisations.get(database.app, member, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(remove(owner, owner)).rejects.toBeInstanceOf(ConflictError);
    expect(await members()).toHaveLength(1);
    // A person who went can come again.
    await answer(member, (await invite(member.email, 'viewer')).id);
    expect(await members()).toHaveLength(2);
  });

  it('keeps one owner if two owners go at the same time', async () => {
    const second = await join('owner');
    const ids = [await memberId(owner), await memberId(second)] as const;
    const results = await Promise.allSettled([
      organisations.removeMember(database.app, owner, id, ids[0], meta),
      organisations.removeMember(database.app, second, id, ids[1], meta),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  });

  it('are not visible to a different person', async () => {
    await expect(members(guest)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('the check of an organisation (rule 4.3)', () => {
  const numbers = { registrationNumber: 'U12345', taxNumber: '27AAACA1234A1Z5' };
  const reason = 'The register shows this company.';
  const ask = (by: Person = owner) =>
    organisations.requestVerification(database.app, by, id, numbers, meta);
  const decide = (by: ActorIdentity, isAccepted: boolean) =>
    admin.resolveOrganisation(database.app, by, { id, isAccepted, reason }, meta);
  const officer = async (country: string): Promise<Person> => {
    const someone = { ...(await person()), authStrength: 'passkey' as const };
    await addRole(database, someone.userId, 'admin', country);
    return someone;
  };
  const waiting = async (by: ActorIdentity) =>
    (await admin.listOrganisations(database.app, by, { status: 'pending' })).items.filter(
      (item) => item.id === id,
    );

  it('starts with a request of the owner, and an administrator decides', async () => {
    const india = await officer('IN');
    await expect(decide(india, true)).rejects.toBeInstanceOf(ConflictError);
    await expect(ask(await join('admin'))).rejects.toBeInstanceOf(ForbiddenError);
    await ask();
    await expect(ask()).rejects.toBeInstanceOf(ConflictError);
    expect(await waiting(india)).toMatchObject([{ name: 'Acme', ...numbers }]);
    await decide(india, true);
    expect(await organisations.get(database.app, owner, id)).toMatchObject({
      verificationStatus: 'verified',
      ...numbers,
    });
    await expect(ask()).rejects.toBeInstanceOf(ConflictError);
  });

  it('shows the reason of a refusal, and permits a new request', async () => {
    await ask();
    await decide(await officer('IN'), false);
    expect(await organisations.get(database.app, owner, id)).toMatchObject({
      verificationStatus: 'rejected',
      verificationReason: reason,
    });
    await ask();
    expect(await organisations.get(database.app, owner, id)).toMatchObject({
      verificationStatus: 'pending',
      verificationReason: null,
    });
  });

  it('is not possible for a member, or for an administrator of a different country', async () => {
    await ask();
    const america = await officer('US');
    expect(await waiting(america)).toEqual([]);
    await expect(decide(america, true)).rejects.toBeInstanceOf(NotFoundError);
    const own = await officer('IN');
    await answer(own, (await invite(own.email, 'viewer')).id);
    await expect(decide(own, true)).rejects.toBeInstanceOf(ForbiddenError);
    // An owner cannot go around the check with direct SQL.
    await addRole(database, owner.userId, 'admin', 'IN');
    await expect(decide({ ...owner, authStrength: 'passkey' }, true)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
