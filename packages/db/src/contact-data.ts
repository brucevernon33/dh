import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/*
 * Encryption of stored contact data with AES-256-GCM (rule 15.3).
 * docs/architecture/step-1-database-security.md explains the design and its limits.
 *
 * A stored value is `v1.` and the base64url text of: nonce (12 bytes), ciphertext, tag (16 bytes).
 */

export type EncryptedColumn =
  | 'users.email'
  | 'users.phone_number'
  | 'verifications.identifier'
  | 'verifications.value'
  | 'referral_candidates.name'
  | 'referral_candidates.email'
  | 'referral_candidates.phone_number'
  | 'opportunity_candidates.name'
  | 'opportunity_candidates.email'
  | 'webhooks.secret'
  | 'agents.secret';

const PREFIX = 'v1.';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** The secrets of the contact data. A key change replaces `cipher` and keeps `hash`. */
export type DataKey = { cipher: Buffer; hash: Buffer };
type Keys = { cipher: Buffer; nonce: Buffer; hash: Buffer };
let keys: Keys | undefined;

export function readKey(base64: string): Buffer {
  const secret = Buffer.from(base64, 'base64');
  if (secret.length !== 32) throw new Error('The contact data key must have 32 bytes.');
  return secret;
}

function derive({ cipher, hash }: DataKey): Keys {
  const make = (secret: Buffer, name: string) =>
    Buffer.from(hkdfSync('sha256', secret, '', `dh.contact-data.v1.${name}`, 32));
  return { cipher: make(cipher, 'cipher'), nonce: make(cipher, 'nonce'), hash: make(hash, 'hash') };
}

/** Sets the key for this process. Call it before the first query. */
export function setDataKey(key: DataKey): void {
  keys = derive(key);
}

/** Uses one key of 32 bytes (base64) for all purposes, without a wrapped data key. */
export function setContactDataKey(base64: string): void {
  const secret = readKey(base64);
  setDataKey({ cipher: secret, hash: secret });
}

function currentKeys(): Keys {
  if (!keys) throw new Error('This process has no contact data key. Set CONTACT_DATA_KEY.');
  return keys;
}

function encrypt(key: Buffer, column: EncryptedColumn, text: string, nonce: Buffer): string {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  // The name of the column is part of the tag. Thus, a value cannot move to a different column.
  cipher.setAAD(Buffer.from(column));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

/**
 * Gives the same value for the same text. Thus, `=` and a unique constraint operate.
 * The nonce is a keyed hash of the text, so two different texts do not use the same nonce.
 */
export const encryptForLookup = (column: EncryptedColumn, text: string): string =>
  encryptSame(currentKeys(), column, text);

function encryptSame(key: Keys, column: EncryptedColumn, text: string): string {
  const nonce = createHmac('sha256', key.nonce).update(`${column}\0${text}`).digest();
  return encrypt(key.cipher, column, text, nonce.subarray(0, NONCE_BYTES));
}

/** Gives a different value each time. Use it if no query looks for the value. */
export const encryptRandom = (column: EncryptedColumn, text: string): string =>
  encrypt(currentKeys().cipher, column, text, randomBytes(NONCE_BYTES));

/** Makes a function that changes a stored value from one data key to a different one. */
export function createReencrypt(from: DataKey, to: DataKey) {
  const [old, next] = [derive(from), derive(to)];
  return (column: EncryptedColumn, stored: string, isLookup: boolean): string => {
    const text = decryptWith(old.cipher, column, stored);
    return isLookup
      ? encryptSame(next, column, text)
      : encrypt(next.cipher, column, text, randomBytes(NONCE_BYTES));
  };
}

export const decrypt = (column: EncryptedColumn, stored: string): string =>
  decryptWith(currentKeys().cipher, column, stored);

function decryptWith(key: Buffer, column: EncryptedColumn, stored: string): string {
  try {
    if (!stored.startsWith(PREFIX)) throw new Error('unknown version');
    const bytes = Buffer.from(stored.slice(PREFIX.length), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(column));
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    const body = bytes.subarray(NONCE_BYTES, -TAG_BYTES);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    // Do not include the cause or the value. A plain value would come into the log.
    throw new Error(`The value of ${column} cannot be decrypted.`);
  }
}

/** A keyed hash, for a key that must not show the contact data in it. */
export const hash = (text: string): string =>
  createHmac('sha256', currentKeys().hash).update(text).digest('base64url');
