import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/tokens.css'), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}\n', start));
  const pairs = [...body.matchAll(/(--[\w-]+):\s*([^;]*);/g)];
  return Object.fromEntries(
    pairs.map((pair) => [pair[1] as string, (pair[2] as string).replace(/\s+/g, ' ')]),
  );
}

const day = tokens(':root');
const night = tokens(':root[data-theme="night"]');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

test('the system night theme is equal to the selected night theme', () => {
  expect(tokens(':root:not([data-theme])')).toEqual(night);
  expect(Object.keys(night)).toEqual(Object.keys(day).filter((name) => name in night));
  expect(Object.keys(day)).toEqual(Object.keys(night));
});

const textPairs = [
  ['--ink', '--ground'],
  ['--ink', '--surface'],
  ['--ink', '--sunken'],
  ['--muted', '--ground'],
  ['--muted', '--surface'],
  ['--muted', '--sunken'],
  ['--lit-ink', '--lit'],
  ['--action-ink', '--action'],
  ['--action-ink', '--action-hover'],
  ['--ok', '--ok-soft'],
  ['--warn', '--warn-soft'],
  ['--danger', '--danger-soft'],
  ['--danger', '--surface'],
  ['--danger-ink', '--danger'],
  ['--ink', '--core-solid'],
] as const;

test.each([
  ['day', day],
  ['night', night],
])('text has a contrast of 4.5 or more in the %s theme', (_name, theme) => {
  for (const [text, background] of textPairs) {
    const ratio = contrast(theme[text] as string, theme[background] as string);
    expect(ratio, `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
  }
});

test.each([
  ['day', day],
  ['night', night],
])('field borders and focus have a contrast of 3 or more in the %s theme', (_name, theme) => {
  for (const line of ['--field-line', '--focus']) {
    for (const background of ['--surface', '--ground', '--sunken']) {
      const ratio = contrast(theme[line] as string, theme[background] as string);
      expect(ratio, `${line} on ${background}`).toBeGreaterThanOrEqual(3);
    }
  }
});
