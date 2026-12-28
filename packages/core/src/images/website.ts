import { resolveTxt } from 'node:dns/promises';
import { ValidationError } from '../errors.ts';
import { fetchPublic, type SendOptions } from '../partners/webhooks.ts';
import { MAX_IMAGE_BYTES, makeCopy } from './copy.ts';

export type FetchOptions = SendOptions & {
  resolveText?: (name: string) => Promise<string[][]>;
};

const MAX_REDIRECTS = 3;
const MAX_CANDIDATES = 4;

/** Follows redirects, and examines each address again (rule 26.7). */
async function download(
  address: string,
  accept: string,
  options: FetchOptions,
): Promise<{ content: Buffer; address: string } | null> {
  let target = address;
  for (let step = 0; step <= MAX_REDIRECTS; step += 1) {
    const answer = await fetchPublic(
      target,
      {
        method: 'GET',
        headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; image fetch)' },
        maxBytes: MAX_IMAGE_BYTES,
      },
      options,
    );
    if (answer.code === 'ok') return { content: answer.content, address: target };
    const next = /^status_30[12378]$/.test(answer.code)
      ? URL.parse(answer.location ?? '', target)
      : null;
    if (!next) return null;
    next.hash = '';
    target = next.href;
  }
  return null;
}

export async function copyFromImage(address: string, options: FetchOptions): Promise<Buffer> {
  const image = await download(address, 'image/png, image/jpeg, image/webp', options);
  if (!image) throw new ValidationError('We could not get an image from this address.');
  return makeCopy(image.content, 'contain');
}

const attribute = (tag: string, name: string): string =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined)
    ?.replaceAll('&amp;', '&') ?? '';

/** The addresses of the icons in a page. The large icon for phones comes first. */
export function findIcons(html: string, address: string): string[] {
  const links = (html.match(/<link\s[^>]{1,2000}>/gi) ?? []).map((tag) => ({
    names: attribute(tag, 'rel').toLowerCase().split(/\s+/),
    href: attribute(tag, 'href'),
  }));
  const phone = links.filter(({ names }) => names.some((name) => name.startsWith('apple-touch')));
  const icons = links.filter(({ names }) => names.includes('icon'));
  const found = [...phone, ...icons].map(({ href }) => URL.parse(href, address)?.href ?? '');
  const standard = URL.parse('/apple-touch-icon.png', address)?.href ?? '';
  return [...new Set([...found, standard])]
    .filter((href) => /^https?:/.test(href) && !/\.(svg|ico)(\?|$)/i.test(href))
    .slice(0, MAX_CANDIDATES);
}

/** Finds the logo or the icon of a website (rule 26.3). */
export async function copyFromWebsite(website: string, options: FetchOptions): Promise<Buffer> {
  const page = await download(website, 'text/html', options);
  if (!page) throw new ValidationError('We could not open this website.');
  for (const icon of findIcons(page.content.toString('utf8'), page.address)) {
    const copy = await copyFromImage(icon, options).catch(() => null);
    if (copy) return copy;
  }
  throw new ValidationError('We found no PNG, JPEG or WebP logo on this website. Upload an image.');
}

/** The DNS record that proves the control of a domain (rule 26.4). Only its owner can add it. */
export const domainRecord = (organisationId: string, website: string) => ({
  name: `_dh.${new URL(website).hostname.replace(/^www\./, '')}`,
  value: `dh-organisation=${organisationId}`,
});

export async function hasDomainRecord(
  record: { name: string; value: string },
  { resolveText = resolveTxt }: FetchOptions,
): Promise<boolean> {
  const rows = await resolveText(record.name).catch(() => []);
  return rows.some((parts) => parts.join('') === record.value);
}
