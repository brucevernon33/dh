import { containsContactData } from './audit/index.ts';
import { ValidationError } from './errors.ts';

type Limits = { min?: number; max: number };

/** Trims the text and examines it. Public text must not contain contact data (rule 5.7). */
export function publicText(name: string, value: string, { min = 1, max }: Limits): string {
  const text = value.trim();
  if (text.length < min || text.length > max) {
    throw new ValidationError(`The ${name} must have ${min} to ${max} characters.`);
  }
  if (containsContactData(text)) {
    throw new ValidationError(`The ${name} must not contain an email address or a phone number.`);
  }
  return text;
}

export const optionalPublicText = (name: string, value: string | null | undefined, max: number) =>
  value?.trim() ? publicText(name, value, { max }) : null;
