import { describe, expect, it } from 'vitest';
import { completeLegal, readLegal } from '@/lib/legal';

const all = {
  LEGAL_NAME: 'Example Ltd',
  LEGAL_CONTACT: '1 Main Street, Pune',
  LEGAL_OFFICER: 'A. Person, help@example.com',
  LEGAL_LAW: 'India, courts of Pune',
  LEGAL_RETENTION: 'three years',
};
const terms = [
  '[LEGAL ENTITY NAME] supplies a platform.',
  'Governing law and courts: [TO BE COMPLETED FOR EACH COUNTRY].',
  'Contact and grievance officer: [NAME, EMAIL, ADDRESS].',
  'Controller: [LEGAL ENTITY NAME AND CONTACT] for each country.',
  'Retention periods: [TO BE COMPLETED].',
];

describe('legal texts', () => {
  it('puts the settings in the text', () => {
    const { values } = readLegal(all);
    expect(terms.map((text) => completeLegal(text, values))).toEqual([
      'Example Ltd supplies a platform.',
      'Governing law and courts: India, courts of Pune.',
      'Contact and grievance officer: A. Person, help@example.com.',
      'Controller: Example Ltd, 1 Main Street, Pune for each country.',
      'Retention periods: three years.',
    ]);
  });

  it('keeps the brackets of a value that is not set', () => {
    const { values } = readLegal({ LEGAL_NAME: 'Example Ltd', LEGAL_LAW: '' });
    expect(completeLegal(terms[1] as string, values)).toBe(terms[1]);
    expect(completeLegal(terms[3] as string, values)).toBe(terms[3]);
  });

  it('is a draft until all values are set and a person approves the texts', () => {
    expect(readLegal(all).isDraft).toBe(true);
    expect(readLegal({ ...all, LEGAL_APPROVED: 'yes' }).isDraft).toBe(false);
    expect(readLegal({ ...all, LEGAL_APPROVED: 'yes', LEGAL_LAW: '' }).isDraft).toBe(true);
  });
});
