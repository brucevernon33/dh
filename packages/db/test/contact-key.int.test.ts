import { randomBytes } from 'node:crypto';
import { getTableColumns, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as contactData from '../src/contact-data.ts';
import {
  changeDataKey,
  changeMasterKey,
  ENCRYPTED,
  initContactDataKey,
  loadContactDataKey,
} from '../src/contact-key.ts';
import * as schema from '../src/schema.ts';
import { addUser, createTestDatabase, type TestDatabase } from '../src/testing.ts';

const newKey = () => randomBytes(32).toString('base64');
const TEST_KEY = Buffer.alloc(32, 'test-key').toString('base64');

let database: TestDatabase;
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const wrapped = async () => (await query('select wrapped from contact_data_keys'))[0]?.wrapped;
const storedEmail = async (id: string) =>
  (await query('select email from users where id = $1', [id]))[0].email as string;

beforeEach(async () => {
  database = await createTestDatabase();
});
afterEach(async () => {
  contactData.setContactDataKey(TEST_KEY);
  await database.drop();
});

describe('the first data key', () => {
  it('is random in an empty database, and only the master key opens it', async () => {
    const master = newKey();
    await initContactDataKey(database.ownerUrl, master);
    await loadContactDataKey(database.app, master);
    const value = contactData.encryptForLookup('users.email', 'a@example.com');
    contactData.setContactDataKey(master);
    expect(() => contactData.decrypt('users.email', value)).toThrow('cannot be decrypted');
    await expect(loadContactDataKey(database.app, newKey())).rejects.toThrow('CONTACT_DATA_KEY');
  });

  it('does not change if the command runs again', async () => {
    const master = newKey();
    await initContactDataKey(database.ownerUrl, master);
    const before = await wrapped();
    await initContactDataKey(database.ownerUrl, master);
    expect(await wrapped()).toBe(before);
    await expect(initContactDataKey(database.ownerUrl, newKey())).rejects.toThrow(
      'CONTACT_DATA_KEY',
    );
  });

  it('keeps the old key if the database has contact data', async () => {
    const id = await addUser(database, { email: 'old@example.com' });
    await initContactDataKey(database.ownerUrl, TEST_KEY);
    await loadContactDataKey(database.app, TEST_KEY);
    expect(contactData.decrypt('users.email', await storedEmail(id))).toBe('old@example.com');
  });

  it('is the master key if the database has no data key', async () => {
    const id = await addUser(database, { email: 'old@example.com' });
    contactData.setContactDataKey(newKey());
    await loadContactDataKey(database.app, TEST_KEY);
    expect(contactData.decrypt('users.email', await storedEmail(id))).toBe('old@example.com');
  });
});

it('changes the master key and keeps the contact data', async () => {
  const id = await addUser(database, { email: 'a@example.com' });
  await initContactDataKey(database.ownerUrl, TEST_KEY);
  const before = await storedEmail(id);
  const next = newKey();
  await changeMasterKey(database.ownerUrl, TEST_KEY, next);
  expect(await storedEmail(id)).toBe(before);
  await loadContactDataKey(database.app, next);
  expect(contactData.decrypt('users.email', before)).toBe('a@example.com');
  await expect(loadContactDataKey(database.app, TEST_KEY)).rejects.toThrow('CONTACT_DATA_KEY');
});

describe('a change of the data key', () => {
  it('encrypts the contact data again and keeps the keyed hashes', async () => {
    const id = await addUser(database, { email: 'a@example.com' });
    await query(`insert into sign_ups (email, network, status) values ($1, 'clear', 'approved')`, [
      contactData.encryptForLookup('users.email', 'b@example.com'),
    ]);
    await query(
      `insert into verifications (identifier, value, expires_at) values ($1, $2, now())`,
      [
        contactData.encryptForLookup('verifications.identifier', '+919876500010'),
        contactData.encryptRandom('verifications.value', 'secret'),
      ],
    );
    await initContactDataKey(database.ownerUrl, TEST_KEY);
    const before = await storedEmail(id);
    const hash = contactData.hash('agent-key:x');

    await changeDataKey(database.ownerUrl, TEST_KEY);

    const after = await storedEmail(id);
    expect(() => contactData.decrypt('users.email', after)).toThrow('cannot be decrypted');
    await loadContactDataKey(database.app, TEST_KEY);
    expect(() => contactData.decrypt('users.email', before)).toThrow('cannot be decrypted');
    // The same text gives the same value, thus a sign-in still finds the person.
    expect(after).toBe(contactData.encryptForLookup('users.email', 'a@example.com'));
    expect((await query('select email from sign_ups where user_id is null'))[0].email).toBe(
      contactData.encryptForLookup('users.email', 'b@example.com'),
    );
    const [row] = await query('select identifier, value from verifications');
    expect(row.identifier).toBe(
      contactData.encryptForLookup('verifications.identifier', '+919876500010'),
    );
    expect(contactData.decrypt('verifications.value', row.value)).toBe('secret');
    expect(contactData.hash('agent-key:x')).toBe(hash);
  });

  it('stops while a service has a connection', async () => {
    await initContactDataKey(database.ownerUrl, TEST_KEY);
    const before = await wrapped();
    await database.app.execute('select 1');
    await expect(changeDataKey(database.ownerUrl, TEST_KEY)).rejects.toThrow('Stop');
    expect(await wrapped()).toBe(before);
  });

  it('changes nothing if one value is not correct', async () => {
    const id = await addUser(database, { email: 'a@example.com' });
    await initContactDataKey(database.ownerUrl, TEST_KEY);
    const before = [await storedEmail(id), await wrapped()];
    await query(
      `insert into sign_ups (email, network, status) values ('v1.wrong', 'clear', 'approved')`,
    );
    await expect(changeDataKey(database.ownerUrl, TEST_KEY)).rejects.toThrow('cannot be decrypted');
    expect([await storedEmail(id), await wrapped()]).toEqual(before);
  });

  it('includes each encrypted column of the schema', () => {
    const found = Object.values(schema)
      .filter((table) => is(table, PgTable))
      .flatMap((table) => Object.values(getTableColumns(table)))
      .filter((column) => {
        try {
          return String(column.mapToDriverValue('x')).startsWith('v1.');
        } catch {
          return false;
        }
      }).length;
    // The query for `sign_ups.email` encrypts it, so the schema does not show it.
    expect(ENCRYPTED).toHaveLength(found + 1);
  });
});
