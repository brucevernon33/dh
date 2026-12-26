import { describe, expect, it } from 'vitest';
import { checkMetadata, containsContactData } from './index.ts';

describe('containsContactData', () => {
  it.each([
    'write to a.b@example.com now',
    'call +91 98765 43210',
    'tel (415) 555-2671',
    '9876543210',
  ])('finds it in "%s"', (text) => expect(containsContactData(text)).toBe(true));
  it.each(['Repeated spam', 'Case 12345 of 2026-12-24', 'Broke rule 21.1.4 @ 10:30'])(
    'permits "%s"',
    (text) => expect(containsContactData(text)).toBe(false),
  );
});

describe('checkMetadata', () => {
  it('accepts the permitted keys', () => {
    expect(checkMetadata('role.granted', { role: 'admin', reason: 'New person' })).toEqual({
      role: 'admin',
      reason: 'New person',
    });
  });
  it('refuses a key that the action does not permit', () => {
    expect(() => checkMetadata('role.granted', { role: 'admin', token: 'x' } as never)).toThrow(
      /token/,
    );
    expect(() => checkMetadata('organisation.created', { reason: 'x' } as never)).toThrow(/reason/);
  });
  it('refuses contact data in a value and does not repeat it', () => {
    const work = () => checkMetadata('user.suspended', { reason: 'mail a@example.com' });
    expect(work).toThrow(/contact data/);
    expect(work).not.toThrow(/example.com/);
  });
});
