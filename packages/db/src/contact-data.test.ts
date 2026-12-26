import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decrypt,
  encryptForLookup,
  encryptRandom,
  hash,
  setContactDataKey,
} from './contact-data.ts';

const KEY = randomBytes(32).toString('base64');
const EMAIL = 'asha@example.com';
beforeEach(() => setContactDataKey(KEY));

describe('encryption for a lookup', () => {
  it('gives the text back, and does not show it', () => {
    const stored = encryptForLookup('users.email', EMAIL);
    expect(stored).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(Buffer.from(stored.slice(3), 'base64url').toString('latin1')).not.toContain('asha');
    expect(decrypt('users.email', stored)).toBe(EMAIL);
  });

  it('gives the same value for the same text, and a different value for each text', () => {
    const stored = encryptForLookup('users.email', EMAIL);
    expect(encryptForLookup('users.email', EMAIL)).toBe(stored);
    expect(encryptForLookup('users.email', 'bsha@example.com').slice(0, 19)).not.toBe(
      stored.slice(0, 19),
    );
  });

  it('gives a different value with a different key', () => {
    const stored = encryptForLookup('users.email', EMAIL);
    setContactDataKey(randomBytes(32).toString('base64'));
    expect(encryptForLookup('users.email', EMAIL)).not.toBe(stored);
    expect(() => decrypt('users.email', stored)).toThrow('cannot be decrypted');
  });
});

it('gives a different value each time if no lookup is necessary', () => {
  const first = encryptRandom('verifications.value', '123456:0');
  expect(encryptRandom('verifications.value', '123456:0')).not.toBe(first);
  expect(decrypt('verifications.value', first)).toBe('123456:0');
});

describe('decryption', () => {
  it('refuses a value of a different column', () => {
    const stored = encryptForLookup('verifications.identifier', '+919876500001');
    expect(() => decrypt('users.phone_number', stored)).toThrow('cannot be decrypted');
  });

  it('refuses a changed, short or plain value, and does not show it', () => {
    const stored = encryptForLookup('users.email', EMAIL);
    const bytes = Buffer.from(stored.slice(3), 'base64url');
    bytes[14] = (bytes[14] as number) ^ 1;
    for (const bad of [`v1.${bytes.toString('base64url')}`, 'v1.AAAA', EMAIL]) {
      expect(() => decrypt('users.email', bad)).toThrow(
        /^The value of users\.email cannot be decrypted\.$/,
      );
    }
  });
});

it('makes a hash that depends on the key', () => {
  const first = hash(EMAIL);
  expect(hash(EMAIL)).toBe(first);
  setContactDataKey(randomBytes(32).toString('base64'));
  expect(hash(EMAIL)).not.toBe(first);
});

it.each(['', 'short', randomBytes(31).toString('base64'), randomBytes(33).toString('base64')])(
  'refuses a key that does not have 32 bytes (%#)',
  (key) => {
    expect(() => setContactDataKey(key)).toThrow('32 bytes');
  },
);

it('refuses to operate without a key', async () => {
  vi.resetModules();
  const fresh = await import('./contact-data.ts');
  expect(() => fresh.encryptForLookup('users.email', EMAIL)).toThrow('CONTACT_DATA_KEY');
});
