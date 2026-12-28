type Source = Record<string, string | undefined>;

/** The owner of the platform supplies these values. A text keeps its brackets without them. */
export function readLegal(source: Source): { values: Record<string, string>; isDraft: boolean } {
  const read = (name: string) => source[name]?.trim() ?? '';
  const name = read('LEGAL_NAME');
  const contact = read('LEGAL_CONTACT');
  const all = {
    'LEGAL ENTITY NAME': name,
    'LEGAL ENTITY NAME AND CONTACT': name && contact && `${name}, ${contact}`,
    'NAME, EMAIL, ADDRESS': read('LEGAL_OFFICER'),
    'TO BE COMPLETED FOR EACH COUNTRY': read('LEGAL_LAW'),
    'TO BE COMPLETED': read('LEGAL_RETENTION'),
  };
  const values = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== ''));
  const isComplete = Object.keys(values).length === Object.keys(all).length;
  return { values, isDraft: !isComplete || read('LEGAL_APPROVED') !== 'yes' };
}

export const completeLegal = (text: string, values: Record<string, string>): string =>
  text.replace(/\[([^\]]+)\]/g, (whole, name: string) => values[name] ?? whole);
