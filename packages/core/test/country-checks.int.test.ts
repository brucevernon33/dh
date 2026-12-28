import type { ActorIdentity } from '@dh/db';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundError } from '../src/errors.ts';
import { admin, money } from '../src/index.ts';

let database: TestDatabase;
let boss: ActorIdentity;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;
const member = async (countryCode = 'IN'): Promise<ActorIdentity> => ({
  userId: await addUser(database, { countryCode }),
  authStrength: 'password',
});
/** The identity service calls the same function after the correct code. */
const confirmPhone = ({ userId }: ActorIdentity, digits: string) =>
  database.identity.execute(`select app.check_phone_country('${userId}'::uuid, '${digits}')`);
const checksOf = async ({ userId }: ActorIdentity) =>
  (await admin.listCountryChecks(database.app, boss, { limit: 100 })).items.filter(
    (item) => item.userId === userId,
  );
const decide = (id: string, isAccepted: boolean, by = boss) =>
  admin.resolveCountryCheck(
    database.app,
    by,
    { id, isAccepted, reason: 'The person sent a document' },
    meta,
  );
const buy = (who: ActorIdentity) => money.startPlan(database.app, provider, who);
const pay = async (who: ActorIdentity, country: string) => {
  const { paymentId } = await buy(who);
  const [row] = await query('select amount, currency from payments where id = $1', [paymentId]);
  const signed = money.signTestEvent({
    id: `${paymentId}-paid`,
    type: 'paid',
    paymentId,
    amount: Number(row.amount),
    currency: row.currency,
    country,
  });
  await money.receiveEvent(database.app, provider, signed.body, signed.headers);
};

beforeAll(async () => {
  database = await createTestDatabase();
  boss = { userId: await addUser(database), authStrength: 'mfa' };
  await addRole(database, boss.userId, 'global_superadmin');
});
afterAll(() => database.drop());

describe('the country of the phone number and the payment (rules 21.3.5 and 21.3.6)', () => {
  it('needs no check if the countries are the same', async () => {
    const person = await member();
    await confirmPhone(person, '919');
    await pay(person, 'IN');
    expect(await checksOf(person)).toEqual([]);
  });

  it('stops the purchase until an administrator moves the account (rule 21.5.2)', async () => {
    const person = await member('IN');
    await confirmPhone(person, '155');
    await confirmPhone(person, '155');
    const [check, ...others] = await checksOf(person);
    expect(others).toEqual([]);
    expect(check).toMatchObject({ source: 'phone', foundCountry: 'US', canMove: true });
    await expect(buy(person)).rejects.toThrow('examines your country');
    await decide(check?.id as string, true);
    await expect(decide(check?.id as string, false)).rejects.toThrow('has a decision');
    const { price } = await money.getPlan(database.app, person, provider);
    expect(price?.currency).toBe('USD');
    await buy(person);
  });

  it('remembers a decision to keep the country', async () => {
    const person = await member('IN');
    await pay(person, 'ZZ');
    // The paid plan operates during the check.
    expect((await money.getPlan(database.app, person, provider)).status).toBe('active');
    const [check] = await checksOf(person);
    expect(check).toMatchObject({ source: 'payment', foundCountry: 'ZZ', canMove: false });
    await decide(check?.id as string, false);
    await query(
      `select set_config('app.context', 'system', false),
        app.open_country_check($1, 'payment', 'ZZ')`,
      [person.userId],
    );
    expect(await checksOf(person)).toHaveLength(1);
  });

  it('closes the check if the person confirms a number of the correct country', async () => {
    const person = await member('IN');
    await confirmPhone(person, '447');
    expect((await checksOf(person))[0]).toMatchObject({ foundCountry: 'ZZ', decision: null });
    await confirmPhone(person, '919');
    expect((await checksOf(person))[0]).toMatchObject({ decision: 'keep' });
    await buy(person);
  });

  it('is visible to an administrator of the country only', async () => {
    const person = await member('IN');
    await confirmPhone(person, '155');
    const [check] = await checksOf(person);
    const other: ActorIdentity = { userId: await addUser(database), authStrength: 'mfa' };
    await addRole(database, other.userId, 'admin', 'US');
    await expect(decide(check?.id as string, true, other)).rejects.toThrow(NotFoundError);
  });
});
