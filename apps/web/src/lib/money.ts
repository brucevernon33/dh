import type { Need } from '@dh/api/client';

/** The number of decimal digits of a currency, for example 2 for INR and 0 for JPY. */
const digits = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

/** Shows an amount that is in the smallest unit of the currency. */
export function formatMoney(minor: number, currency: string): string {
  // The locale of India gives its own groups of digits, for example ₹1,00,000.
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', {
    style: 'currency',
    currency,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(minor / 10 ** digits(currency));
}

/** Changes the text of a form into the smallest unit. It does not use decimal numbers. */
export function parseMoney(value: string, currency: string): number | null {
  const places = digits(currency);
  const match = /^(\d[\d,]*)(?:\.(\d+))?$/.exec(value.trim());
  const fraction = match?.[2] ?? '';
  if (!match || fraction.length > places) return null;
  const minor = Number(`${match[1]?.replaceAll(',', '')}${fraction.padEnd(places, '0')}`);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/** `parseMoney` refuses zero, because a price cannot be zero. Some limits can. */
export const isZeroAmount = (value: string): boolean => /^0+(\.0*)?$/.test(value.trim());

/** The text of an amount for a form control. */
export const feeInput = (minor: number | null, currency: string): string =>
  minor === null ? '' : (minor / 10 ** digits(currency)).toFixed(digits(currency));

export function rewardText(need: Pick<Need, 'acceptedFee' | 'successFee' | 'currency'>): string {
  return [
    need.acceptedFee === null
      ? null
      : `${formatMoney(need.acceptedFee, need.currency)} for each accepted referral`,
    need.successFee === null
      ? null
      : `${formatMoney(need.successFee, need.currency)} after success`,
  ]
    .filter(Boolean)
    .join(' and ');
}

/** Shows basis points: 1050 is 10.5%. */
export const formatPercent = (bps: number): string => `${bps / 100}%`;

/** Changes the text of a form, for example "10.5", into basis points. */
export function parsePercent(value: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}
