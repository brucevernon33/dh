import type { ActorIdentity } from '@dh/db';
import { addPlan, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors.ts';
import { account, money } from '../src/index.ts';

let database: TestDatabase;
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;
const member = async (countryCode = 'IN'): Promise<ActorIdentity> => ({
  userId: await addUser(database, { countryCode, name: 'Bea Buyer' }),
  authStrength: 'password',
});
const pay = async (who: ActorIdentity) => {
  await addPlan(database, who.userId);
  const { items } = await money.listPayments(database.app, who, {});
  return items[0]?.id as string;
};
const invoice = (who: ActorIdentity, id: string) => money.getInvoice(database.app, who, id);

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());

describe('an invoice (rule 7.6)', () => {
  it('has the next number of its country, and keeps the seller of its date', async () => {
    const people = [await member(), await member(), await member()] as const;
    const seller = 'DH India Private Limited, Mumbai, tax number 27ABCDE1234F1Z5';
    await query(`update countries set invoice_seller = $1 where code = 'IN'`, [seller]);
    const first = await pay(people[0]);
    await query(`update countries set invoice_seller = 'A different company' where code = 'IN'`);
    // Two payments at the same time cannot get the same number.
    await Promise.all(people.slice(1).map((person) => addPlan(database, person.userId)));
    const year = new Date().getFullYear();
    expect(await invoice(people[0], first)).toMatchObject({
      number: `IN-${year}-000001`,
      buyerName: 'Bea Buyer',
      countryName: 'India',
      seller,
    });
    const numbers = await query(`select number from invoices where country_code = 'IN' order by 1`);
    expect(numbers.map(({ number }) => number)).toEqual([1, 2, 3]);
  });

  it('is for its buyer only', async () => {
    const buyer = await member();
    const id = await pay(buyer);
    await expect(invoice(await member(), id)).rejects.toThrow(NotFoundError);
    await expect(invoice(buyer, 'no-id')).rejects.toThrow(NotFoundError);
  });
});

describe('the time zone (rule 6.7)', () => {
  it('is the zone of the country until the user selects one', async () => {
    const person = await member();
    const zone = async () => (await account.getProfile(database.app, person)).user.timeZone;
    expect(await zone()).toBe('Asia/Kolkata');
    await account.setTimeZone(database.app, person, 'Europe/Rome');
    expect(await zone()).toBe('Europe/Rome');
    await expect(account.setTimeZone(database.app, person, 'Mars/Base')).rejects.toThrow(
      ValidationError,
    );
    await account.setTimeZone(database.app, person, null);
    expect(await zone()).toBe('Asia/Kolkata');
  });
});
