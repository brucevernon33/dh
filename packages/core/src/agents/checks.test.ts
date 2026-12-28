import { describe, expect, it } from 'vitest';
import { type AgentCheck, examineResult, readChecks, readData } from './checks.ts';

const text: AgentCheck = { field: 'summary', kind: 'text', min: 5, max: 10 };

describe('examineResult', () => {
  it.each([
    [text, { summary: 'A text' }, null],
    [text, { summary: 'A' }, 'check_summary'],
    [text, { summary: '     A     ' }, 'check_summary'],
    [text, { summary: 'A text that is too long' }, 'check_summary'],
    [text, { summary: 12345 }, 'check_summary'],
    [text, {}, 'check_summary'],
    [{ field: 'text', kind: 'text' }, { text: ' ' }, 'check_text'],
    [{ field: 'toString', kind: 'text' }, {}, 'check_toString'],
    [{ field: 'n', kind: 'number', min: -1, max: 1 }, { n: 0 }, null],
    [{ field: 'n', kind: 'number', max: 1 }, { n: 2 }, 'check_n'],
    [{ field: 'items', kind: 'list', min: 2 }, { items: [1, 2] }, null],
    [{ field: 'items', kind: 'list' }, { items: [] }, 'check_items'],
    [{ field: 'ok', kind: 'boolean' }, { ok: true }, null],
    [{ field: 'ok', kind: 'boolean' }, { ok: false }, 'check_ok'],
  ] as [AgentCheck, Record<string, unknown>, string | null][])(
    'examines %j with %j',
    (check, result, problem) => {
      expect(examineResult([check], result)).toBe(problem);
    },
  );
});

describe('readChecks', () => {
  it('refuses checks that are not correct', () => {
    for (const checks of [
      [],
      [text, text],
      [{ field: 'a b', kind: 'text' }],
      [{ field: 'a', kind: 'text', min: 5, max: 4 }],
      [{ field: 'a', kind: 'text', min: -1 }],
      [{ field: 'a', kind: 'boolean', min: 1 }],
    ] as AgentCheck[][]) {
      expect(() => readChecks(checks)).toThrow();
    }
    expect(readChecks([text])).toEqual([text]);
  });
});

describe('readData', () => {
  it('refuses contact data in each place', () => {
    for (const data of [
      { a: 'Write to jo@example.com' },
      { a: [{ b: 'Call +91 98765 43210' }] },
      { 'jo@example.com': 1 },
      { a: 919876543210 },
    ]) {
      expect(() => readData('input', data)).toThrow('must not contain');
    }
    expect(readData('input', { a: 0.123456789012, b: 'Text' })).toBeTruthy();
  });

  it('refuses data that is not an object, is too large or has too many levels', () => {
    let deep: unknown = 'x';
    for (let level = 0; level < 20; level += 1) deep = [deep];
    for (const data of [null, [], 'x', { a: 'x'.repeat(60_000) }, { deep }, { a: '\u0000' }]) {
      expect(() => readData('input', data)).toThrow();
    }
  });
});
