import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import pg from 'pg';
import type { Db } from './client.ts';
import {
  createReencrypt,
  type DataKey,
  type EncryptedColumn,
  readKey,
  setContactDataKey,
  setDataKey,
} from './contact-data.ts';
import { withContext } from './context.ts';
import { contactDataKeys } from './schema.ts';

/*
 * Envelope encryption of the contact data. A random data key encrypts the columns. The database
 * keeps the data key, wrapped with the master key `CONTACT_DATA_KEY`. The database never gets
 * the master key. docs/architecture/step-1-database-security.md contains the procedures.
 */

/** Each column that contains encrypted text. `isLookup`: a query finds the value with `=`. */
export const ENCRYPTED: readonly {
  table: string;
  column: string;
  name: EncryptedColumn;
  isLookup: boolean;
}[] = [
  { table: 'users', column: 'email', name: 'users.email', isLookup: true },
  { table: 'users', column: 'phone_number', name: 'users.phone_number', isLookup: true },
  { table: 'sign_ups', column: 'email', name: 'users.email', isLookup: true },
  { table: 'organisation_invitations', column: 'email', name: 'users.email', isLookup: true },
  {
    table: 'verifications',
    column: 'identifier',
    name: 'verifications.identifier',
    isLookup: true,
  },
  { table: 'verifications', column: 'value', name: 'verifications.value', isLookup: false },
  {
    table: 'referral_candidates',
    column: 'name',
    name: 'referral_candidates.name',
    isLookup: false,
  },
  {
    table: 'referral_candidates',
    column: 'email',
    name: 'referral_candidates.email',
    isLookup: false,
  },
  {
    table: 'referral_candidates',
    column: 'phone_number',
    name: 'referral_candidates.phone_number',
    isLookup: false,
  },
  {
    table: 'opportunity_candidates',
    column: 'name',
    name: 'opportunity_candidates.name',
    isLookup: false,
  },
  {
    table: 'opportunity_candidates',
    column: 'email',
    name: 'opportunity_candidates.email',
    isLookup: false,
  },
  { table: 'webhooks', column: 'secret', name: 'webhooks.secret', isLookup: false },
  { table: 'agents', column: 'secret', name: 'agents.secret', isLookup: false },
];

const PREFIX = 'k1.';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BATCH = 1000;

const wrappingKey = (master: string) =>
  Buffer.from(hkdfSync('sha256', readKey(master), '', 'dh.contact-data-key.v1', 32));

function wrap(master: string, key: DataKey): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', wrappingKey(master), nonce);
  const body = Buffer.concat([cipher.update(key.cipher), cipher.update(key.hash), cipher.final()]);
  return PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

function unwrap(master: string, wrapped: string): DataKey {
  const key = wrappingKey(master);
  try {
    const bytes = Buffer.from(wrapped.slice(PREFIX.length), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    const body = Buffer.concat([
      decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES)),
      decipher.final(),
    ]);
    return { cipher: body.subarray(0, 32), hash: body.subarray(32) };
  } catch {
    throw new Error('CONTACT_DATA_KEY is not the master key of this database.');
  }
}

/**
 * Sets the data key for this process. Call it before the first query for contact data.
 * A database without a data key uses the master key directly, for example in development.
 */
export async function loadContactDataKey(db: Db, master: string): Promise<void> {
  const [row] = await withContext(db, 'system', (tx) =>
    tx.select({ wrapped: contactDataKeys.wrapped }).from(contactDataKeys),
  );
  if (row) setDataKey(unwrap(master, row.wrapped));
  else setContactDataKey(master);
}

/**
 * One transaction as `dh_owner`. The lock permits one key command at a time. A service that starts
 * at the same time waits for the new key.
 */
async function asOwner<T>(
  ownerUrl: string,
  work: (client: pg.Client, wrapped: string | undefined) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: ownerUrl, application_name: 'dh-contact-key' });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('lock table contact_data_keys in access exclusive mode');
    const { rows } = await client.query<{ wrapped: string }>(
      'select wrapped from contact_data_keys',
    );
    const result = await work(client, rows[0]?.wrapped);
    await client.query('commit');
    return result;
  } finally {
    // Without a commit, the end of the connection cancels the transaction.
    await client.end();
  }
}

const NO_KEY = 'The database has no data key. Run the command "init" first.';
const save = (client: pg.Client, wrapped: string) =>
  client.query('update contact_data_keys set wrapped = $1, updated_at = now()', [wrapped]);

/** Makes the data key. It is safe to run it again. */
export const initContactDataKey = (ownerUrl: string, master: string): Promise<void> =>
  asOwner(ownerUrl, async (client, wrapped) => {
    if (wrapped !== undefined) {
      unwrap(master, wrapped);
      return;
    }
    const used = await client.query<{ used: boolean }>(
      `select ${[...new Set(ENCRYPTED.map(({ table }) => table))]
        .map((table) => `exists (select 1 from ${table})`)
        .join(' or ')} as used`,
    );
    // The master key encrypted the data of a database without a data key.
    const old = readKey(master);
    const key = used.rows[0]?.used
      ? { cipher: old, hash: old }
      : { cipher: randomBytes(32), hash: randomBytes(32) };
    await client.query('insert into contact_data_keys (wrapped) values ($1)', [wrap(master, key)]);
  });

/** Wraps the data key with a new master key. The contact data does not change. */
export const changeMasterKey = (ownerUrl: string, master: string, next: string): Promise<void> =>
  asOwner(ownerUrl, async (client, wrapped) => {
    if (wrapped === undefined) throw new Error(NO_KEY);
    await save(client, wrap(next, unwrap(master, wrapped)));
  });

/**
 * Encrypts all contact data with a new data key, in one transaction. The services must not
 * operate, because they keep the old key in memory. The hash secret stays, because nobody can
 * calculate the keyed hashes of client secrets, agent keys and consent links again.
 */
export const changeDataKey = (ownerUrl: string, master: string): Promise<number> =>
  asOwner(ownerUrl, async (client, wrapped) => {
    if (wrapped === undefined) throw new Error(NO_KEY);
    const tables = [...new Set(ENCRYPTED.map(({ table }) => table))];
    const users = await client.query(
      `select 1 from pg_stat_activity where datname = current_database() and usename = 'dh_app'`,
    );
    if (users.rowCount) throw new Error('Stop the API and the worker first.');
    await client.query('set local statement_timeout = 0');
    await client.query(`lock table ${tables.join(', ')} in access exclusive mode`);

    const old = unwrap(master, wrapped);
    const next = { cipher: randomBytes(32), hash: old.hash };
    const reencrypt = createReencrypt(old, next);
    let count = 0;
    for (const { table, column, name, isLookup } of ENCRYPTED) {
      await client.query(
        `declare stored no scroll cursor for
           select ctid::text as place, ${column} as value from ${table} where ${column} is not null`,
      );
      for (;;) {
        const { rows } = await client.query<{ place: string; value: string }>(
          `fetch ${BATCH} from stored`,
        );
        if (rows.length === 0) break;
        const changed = await client.query(
          `update ${table} t set ${column} = v.value
           from unnest($1::text[]::tid[], $2::text[]) v (place, value) where t.ctid = v.place`,
          [rows.map((row) => row.place), rows.map((row) => reencrypt(name, row.value, isLookup))],
        );
        if (changed.rowCount !== rows.length) throw new Error(`A row of ${table} did not change.`);
        count += rows.length;
      }
      await client.query('close stored');
    }
    await save(client, wrap(master, next));
    return count;
  });
