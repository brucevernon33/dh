import { describe, expect, it } from 'vitest';
import { ValidationError } from './errors.ts';
import { decodeCursor, encodeCursor, toPage } from './page.ts';
import { safeError } from './safe-error.ts';
import { uuidv7 } from './uuid.ts';

describe('uuidv7', () => {
  it('has the correct version, variant and time sequence', () => {
    const first = uuidv7(1_700_000_000_000);
    const second = uuidv7(1_700_000_000_001);
    expect(first).toMatch(/^018bcfe5-6800-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first < second).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => uuidv7())).size).toBe(1000);
  });
});

describe('page', () => {
  it('reads its own cursor and refuses a different text', () => {
    const id = uuidv7();
    expect(decodeCursor(encodeCursor(id))).toBe(id);
    expect(decodeCursor(undefined)).toBeUndefined();
    for (const bad of ['x', 'JyBvciAxPTE', id]) {
      expect(() => decodeCursor(bad)).toThrow(ValidationError);
    }
  });
  it('gives a cursor only if there are more rows', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(toPage(rows, 2)).toEqual({
      items: [{ id: 'a' }, { id: 'b' }],
      nextCursor: encodeCursor('b'),
    });
    expect(toPage(rows, 3)).toEqual({ items: rows });
  });
});

describe('safeError', () => {
  it('removes the values of a failed query', () => {
    const cause = Object.assign(new Error('duplicate key value'), {
      code: '23505',
      constraint: 'users_email_unique',
      detail: 'Key (email)=(secret@example.com) already exists.',
    });
    const error = Object.assign(
      new Error('Failed query: insert\nparams: secret@example.com,pwd-value'),
      {
        query: 'insert',
        params: ['secret@example.com', 'pwd-value'],
        cause,
      },
    );
    const safe = JSON.stringify(safeError(error));
    expect(safe).toContain('23505');
    expect(safe).toContain('users_email_unique');
    expect(safe).not.toMatch(/secret@|pwd-value/);
  });
  it('removes email addresses from a message', () => {
    expect(JSON.stringify(safeError(new Error('No user a.b@example.com')))).not.toContain('a.b@');
  });
});
