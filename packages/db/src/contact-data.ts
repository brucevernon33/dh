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
  | 'webhooks.secret'
  | 'agents.secret';

const PREFIX = 'v1.';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

type Keys = { cipher: Buffer; nonce: Buffer; hash: Buffer };
let keys: Keys | undefined;

/** Sets the key for this process: 32 bytes as base64. Call it before the first query. */
export function setContactDataKey(base64: string): void {
  const secret = Buffer.from(base64, 'base64');
  if (secret.length !== 32) throw new Error('The contact data key must have 32 bytes.');
  const derive = (name: string) =>
    Buffer.from(hkdfSync('sha256', secret, '', `dh.contact-data.v1.${name}`, 32));
  keys = { cipher: derive('cipher'), nonce: derive('nonce'), hash: derive('hash') };
}

function currentKeys(): Keys {
  if (!keys) throw new Error('This process has no contact data key. Set CONTACT_DATA_KEY.');
  return keys;
}

function encrypt(column: EncryptedColumn, text: string, nonce: Buffer): string {
  const cipher = createCipheriv('aes-256-gcm', currentKeys().cipher, nonce);
  // The name of the column is part of the tag. Thus, a value cannot move to a different column.
  cipher.setAAD(Buffer.from(column));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

/**
 * Gives the same value for the same text. Thus, `=` and a unique constraint operate.
 * The nonce is a keyed hash of the text, so two different texts do not use the same nonce.
 */
export function encryptForLookup(column: EncryptedColumn, text: string): string {
  const nonce = createHmac('sha256', currentKeys().nonce).update(`${column}\0${text}`).digest();
  return encrypt(column, text, nonce.subarray(0, NONCE_BYTES));
}

/** Gives a different value each time. Use it if no query looks for the value. */
export const encryptRandom = (column: EncryptedColumn, text: string): string =>
  encrypt(column, text, randomBytes(NONCE_BYTES));

export function decrypt(column: EncryptedColumn, stored: string): string {
  const { cipher: key } = currentKeys();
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
