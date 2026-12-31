import type { Need } from '@dh/api/client';
import { describe, expect, test } from 'vitest';
import {
  feeInput,
  formatMoney,
  formatPercent,
  isZeroAmount,
  parseMoney,
  parsePercent,
  rewardText,
} from '@/lib/money';

describe('parseMoney', () => {
  test.each([
    ['5000', 'INR', 500_000],
    ['5,000.50', 'INR', 500_050],
    [' 0.01 ', 'USD', 1],
    ['1.1', 'USD', 110],
    ['500', 'JPY', 500],
    ['1.234', 'KWD', 1234],
  ])('reads %j in %s', (value, currency, minor) => expect(parseMoney(value, currency)).toBe(minor));

  test.each([
    ['', 'INR'],
    ['0', 'INR'],
    ['-5', 'INR'],
    ['1.234', 'INR'],
    ['1.5', 'JPY'],
    ['5 000', 'INR'],
    ['1e3', 'INR'],
    ['99999999999999999', 'INR'],
  ])('refuses %j in %s', (value, currency) => expect(parseMoney(value, currency)).toBeNull());
});

test('shows an amount and puts it back in a form without a change', () => {
  expect(formatMoney(6_000_000, 'INR')).toBe('₹60,000');
  expect(formatMoney(120, 'USD')).toBe('US$1.20');
  for (const [minor, currency] of [
    [6_000_050, 'INR'],
    [500, 'JPY'],
  ] as const) {
    expect(parseMoney(feeInput(minor, currency), currency)).toBe(minor);
  }
  expect(feeInput(null, 'INR')).toBe('');
});

test('tells when the reward is due', () => {
  const need = { currency: 'INR', acceptedFee: null, successFee: null } as Need;
  expect(rewardText({ ...need, successFee: 500_000 })).toBe('₹5,000 after success');
  expect(rewardText({ ...need, acceptedFee: 10_000 })).toBe('₹100 for each accepted referral');
  expect(rewardText({ ...need, acceptedFee: 10_000, successFee: 500_000 })).toBe(
    '₹100 for each accepted referral and ₹5,000 after success',
  );
});

test('changes a percent value into basis points and back', () => {
  expect(parsePercent('10')).toBe(1000);
  expect(parsePercent(' 10.5 ')).toBe(1050);
  expect(parsePercent('0.07')).toBe(7);
  for (const value of ['', '-1', '10.555', '10%', '1e2']) expect(parsePercent(value)).toBeNull();
  expect(formatPercent(1050)).toBe('10.5%');
  expect(formatPercent(0)).toBe('0%');
});

test('recognizes zero with and without decimal digits', () => {
  for (const value of ['0', '0.00', ' 0. ', '00']) expect(isZeroAmount(value)).toBe(true);
  for (const value of ['', '0.01', '-0', '0,00', 'zero']) expect(isZeroAmount(value)).toBe(false);
});
